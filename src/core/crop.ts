import type { NormalizedCropRect, PdfBoundingBox, PixelBounds, RotationDegrees } from './types';

export const MM_TO_PT = 72 / 25.4;

export function mmToPt(mm: number): number {
  return mm * MM_TO_PT;
}

export function normalizeRotation(angle: number): RotationDegrees {
  const normalized = ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
  if (normalized === 90 || normalized === 180 || normalized === 270) {
    return normalized;
  }
  return 0;
}

export interface DetectBoundsOptions {
  /** Luminance/channel threshold below which a pixel counts as content (0..255). Default 245. */
  whiteThreshold?: number;
  /** Alpha threshold above which a pixel counts as opaque enough to inspect. Default 12. */
  alphaThreshold?: number;
  /** Pixel sampling stride for speed (1 = every pixel). Default 2. */
  stride?: number;
}

/**
 * Scans an RGBA pixel buffer (top-left origin) to find the tightest bounding box
 * enclosing all non-white, non-transparent pixels.
 */
export function detectContentPixelBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: DetectBoundsOptions = {},
): PixelBounds {
  const whiteThreshold = options.whiteThreshold ?? 245;
  const alphaThreshold = options.alphaThreshold ?? 12;
  const stride = Math.max(1, Math.floor(options.stride ?? 2));

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += stride) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += stride) {
      const idx = rowOffset + x * 4;
      const a = rgba[idx + 3];
      if (a <= alphaThreshold) continue;

      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      if (r < whiteThreshold || g < whiteThreshold || b < whiteThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1, empty: true };
  }

  // Refine edges within stride radius so thin borders/text strokes are never clipped
  if (stride > 1) {
    minX = Math.max(0, minX - stride);
    minY = Math.max(0, minY - stride);
    maxX = Math.min(width - 1, maxX + stride);
    maxY = Math.min(height - 1, maxY + stride);
  }

  return { minX, minY, maxX, maxY, empty: false };
}

/**
 * Converts a detected pixel bounding box on an upright rendered canvas into
 * a normalized [0..1] visual crop rectangle with extra safety padding.
 */
export function computeVisualCropRect(
  bounds: PixelBounds,
  canvasWidth: number,
  canvasHeight: number,
  visualPageWidthPt: number,
  visualPageHeightPt: number,
  paddingMm: number,
): NormalizedCropRect {
  if (bounds.empty || canvasWidth <= 0 || canvasHeight <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }

  const padPt = Math.max(0, mmToPt(paddingMm));
  const padNormX = visualPageWidthPt > 0 ? padPt / visualPageWidthPt : 0;
  const padNormY = visualPageHeightPt > 0 ? padPt / visualPageHeightPt : 0;

  const rawLeft = bounds.minX / canvasWidth;
  const rawTop = bounds.minY / canvasHeight;
  const rawRight = (bounds.maxX + 1) / canvasWidth;
  const rawBottom = (bounds.maxY + 1) / canvasHeight;

  const left = clamp(rawLeft - padNormX, 0, 1);
  const top = clamp(rawTop - padNormY, 0, 1);
  const right = clamp(rawRight + padNormX, 0, 1);
  const bottom = clamp(rawBottom + padNormY, 0, 1);

  const width = right - left;
  const height = bottom - top;

  // Guard against degenerate tiny noise specks (< 2% of width or height)
  if (width < 0.02 || height < 0.02) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }

  return { x: left, y: top, width, height };
}

/**
 * Converts a normalized upright visual crop rectangle (top-left origin) into
 * unrotated PDF user-space bounding box (bottom-left origin), accounting for
 * the source page's full box and intrinsic /Rotate angle.
 */
export function visualCropToPdfBox(
  fullBox: PdfBoundingBox,
  visualCrop: NormalizedCropRect,
  intrinsicRotationCW: RotationDegrees,
): PdfBoundingBox {
  const fullW = fullBox.right - fullBox.left;
  const fullH = fullBox.top - fullBox.bottom;

  // Map normalized visual corner (vx, vy) where vx,vy in [0,1] from top-left
  // to normalized unrotated PDF coordinates (ux, uy) where ux,uy in [0,1] from bottom-left.
  const mapPoint = (vx: number, vy: number): [number, number] => {
    switch (intrinsicRotationCW) {
      case 0:
        return [vx, 1 - vy];
      case 90:
        // Rotated 90° CW: visual top-left is unrotated bottom-left (0,0), visual top-right is (0,1)
        return [vy, vx];
      case 180:
        return [1 - vx, vy];
      case 270:
        // Rotated 270° CW (90° CCW): visual top-left is unrotated top-right (1,1)
        return [1 - vy, 1 - vx];
    }
  };

  const corners: Array<[number, number]> = [
    mapPoint(visualCrop.x, visualCrop.y),
    mapPoint(visualCrop.x + visualCrop.width, visualCrop.y),
    mapPoint(visualCrop.x, visualCrop.y + visualCrop.height),
    mapPoint(visualCrop.x + visualCrop.width, visualCrop.y + visualCrop.height),
  ];

  let minU = 1;
  let maxU = 0;
  let minV = 1;
  let maxV = 0;

  for (const [u, v] of corners) {
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  return {
    left: fullBox.left + clamp(minU, 0, 1) * fullW,
    right: fullBox.left + clamp(maxU, 0, 1) * fullW,
    bottom: fullBox.bottom + clamp(minV, 0, 1) * fullH,
    top: fullBox.bottom + clamp(maxV, 0, 1) * fullH,
  };
}

export function computeSavedAreaPercent(visualCrop: NormalizedCropRect): number {
  const kept = clamp(visualCrop.width * visualCrop.height, 0, 1);
  return Math.round((1 - kept) * 100);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
