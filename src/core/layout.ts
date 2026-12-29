import { mmToPt, normalizeRotation } from './crop';
import type {
  CutLine,
  GridPreset,
  ImpositionSettings,
  InvoicePageItem,
  PlacedItem,
  RotationDegrees,
  SheetOrientation,
  SheetPlan,
} from './types';

/** ISO 216 A4 dimensions in PDF points (210mm × 297mm) */
export const A4_PORTRAIT_WIDTH_PT = mmToPt(210);
export const A4_PORTRAIT_HEIGHT_PT = mmToPt(297);

export function getSheetDimensionsPt(orientation: SheetOrientation): {
  widthPt: number;
  heightPt: number;
} {
  if (orientation === 'landscape') {
    return { widthPt: A4_PORTRAIT_HEIGHT_PT, heightPt: A4_PORTRAIT_WIDTH_PT };
  }
  return { widthPt: A4_PORTRAIT_WIDTH_PT, heightPt: A4_PORTRAIT_HEIGHT_PT };
}

export function getGridDimensions(
  preset: GridPreset,
  orientation: SheetOrientation,
): { rows: number; cols: number } {
  switch (preset) {
    case '1up':
      return { rows: 1, cols: 1 };
    case '2up':
      return orientation === 'portrait' ? { rows: 2, cols: 1 } : { rows: 1, cols: 2 };
    case '4up':
      return { rows: 2, cols: 2 };
    case '6up':
      return orientation === 'portrait' ? { rows: 3, cols: 2 } : { rows: 2, cols: 3 };
  }
}

export function getEffectiveSourceSizePt(
  item: InvoicePageItem,
  globalAutoCrop: boolean,
): { widthPt: number; heightPt: number } {
  const useCrop = globalAutoCrop && item.autoCrop;
  const baseW = useCrop ? item.croppedWidthPt : item.originalWidthPt;
  const baseH = useCrop ? item.croppedHeightPt : item.originalHeightPt;

  // Apply user clockwise rotation
  if (item.userRotationCW === 90 || item.userRotationCW === 270) {
    return { widthPt: baseH, heightPt: baseW };
  }
  return { widthPt: baseW, heightPt: baseH };
}

/**
 * Plans all A4 output sheets and computes exact cell coordinates,
 * optimal auto-rotation (when enabled), aspect-preserving scaling, and cut lines.
 */
export function buildSheetPlans(
  items: InvoicePageItem[],
  settings: ImpositionSettings,
): SheetPlan[] {
  const { widthPt, heightPt } = getSheetDimensionsPt(settings.orientation);
  const { rows, cols } = getGridDimensions(settings.preset, settings.orientation);
  const perSheet = rows * cols;

  if (items.length === 0) {
    return [];
  }

  const marginPt = Math.max(0, mmToPt(settings.marginMm));
  const gapPt = Math.max(0, mmToPt(settings.gapMm));
  const footerReservePt = settings.showPageNumbers ? mmToPt(5) : 0;

  const usableW = Math.max(20, widthPt - marginPt * 2 - gapPt * (cols - 1));
  const usableH = Math.max(
    20,
    heightPt - marginPt * 2 - footerReservePt - gapPt * (rows - 1),
  );

  const cellWidth = usableW / cols;
  const cellHeight = usableH / rows;

  const cutLines: CutLine[] = [];
  if (settings.showCutLines) {
    // Vertical cut lines between columns
    for (let c = 1; c < cols; c++) {
      const x = marginPt + c * cellWidth + (c - 0.5) * gapPt;
      cutLines.push({
        x1: x,
        y1: marginPt + footerReservePt,
        x2: x,
        y2: heightPt - marginPt,
      });
    }
    // Horizontal cut lines between rows
    for (let r = 1; r < rows; r++) {
      const y = heightPt - marginPt - r * cellHeight - (r - 0.5) * gapPt;
      cutLines.push({
        x1: marginPt,
        y1: y,
        x2: widthPt - marginPt,
        y2: y,
      });
    }
  }

  const plans: SheetPlan[] = [];
  const totalSheets = Math.ceil(items.length / perSheet);

  for (let sheetIndex = 0; sheetIndex < totalSheets; sheetIndex++) {
    const slice = items.slice(sheetIndex * perSheet, (sheetIndex + 1) * perSheet);
    const placements: PlacedItem[] = slice.map((item, slotIndex) => {
      const row = Math.floor(slotIndex / cols);
      const col = slotIndex % cols;

      // PDF coordinates have origin at bottom-left, so row 0 is at the top of the sheet.
      const cellX = marginPt + col * (cellWidth + gapPt);
      const cellY = heightPt - marginPt - (row + 1) * cellHeight - row * gapPt;

      const { widthPt: srcW, heightPt: srcH } = getEffectiveSourceSizePt(
        item,
        settings.autoCropEnabled,
      );

      const scaleNormal = Math.min(cellWidth / srcW, cellHeight / srcH);
      const scaleRotated = Math.min(cellWidth / srcH, cellHeight / srcW);

      let autoRotationCW: RotationDegrees = 0;
      let scale = scaleNormal;
      let drawWidth = srcW * scaleNormal;
      let drawHeight = srcH * scaleNormal;

      // Only auto-rotate when it yields meaningfully larger scale (> 2% improvement)
      if (settings.autoRotateToFit && scaleRotated > scaleNormal * 1.02) {
        autoRotationCW = 90;
        scale = scaleRotated;
        drawWidth = srcH * scaleRotated;
        drawHeight = srcW * scaleRotated;
      }

      const drawX = cellX + (cellWidth - drawWidth) / 2;
      const drawY = cellY + (cellHeight - drawHeight) / 2;

      const previewRotationCW = normalizeRotation(item.userRotationCW + autoRotationCW);
      const totalPdfRotationCW = normalizeRotation(
        item.intrinsicRotationCW + item.userRotationCW + autoRotationCW,
      );

      return {
        item,
        slotIndex,
        row,
        col,
        cellX,
        cellY,
        cellWidth,
        cellHeight,
        drawX,
        drawY,
        drawWidth,
        drawHeight,
        autoRotationCW,
        totalPdfRotationCW,
        previewRotationCW,
        scale,
      };
    });

    plans.push({
      sheetIndex,
      widthPt,
      heightPt,
      rows,
      cols,
      placements,
      cutLines,
    });
  }

  return plans;
}

/**
 * Computes exact pdf-lib drawPage options (anchor x, y, unrotated draw width/height,
 * and counter-clockwise rotation angle) so the rotated embedded page lands precisely
 * inside [drawX, drawX + drawWidth] × [drawY, drawY + drawHeight].
 */
export function computePdfLibDrawTransform(
  drawX: number,
  drawY: number,
  drawWidth: number,
  drawHeight: number,
  totalPdfRotationCW: RotationDegrees,
): {
  x: number;
  y: number;
  width: number;
  height: number;
  rotateCCW: RotationDegrees;
} {
  const rotateCCW = normalizeRotation(360 - totalPdfRotationCW);

  switch (rotateCCW) {
    case 0:
      return {
        x: drawX,
        y: drawY,
        width: drawWidth,
        height: drawHeight,
        rotateCCW: 0,
      };
    case 90:
      // 90° CCW swaps axes: embedded width maps along +Y (drawHeight), embedded height maps along -X (drawWidth)
      return {
        x: drawX + drawWidth,
        y: drawY,
        width: drawHeight,
        height: drawWidth,
        rotateCCW: 90,
      };
    case 180:
      return {
        x: drawX + drawWidth,
        y: drawY + drawHeight,
        width: drawWidth,
        height: drawHeight,
        rotateCCW: 180,
      };
    case 270:
      // 270° CCW (= 90° CW): embedded width maps along -Y (drawHeight), embedded height maps along +X (drawWidth)
      return {
        x: drawX,
        y: drawY + drawHeight,
        width: drawHeight,
        height: drawWidth,
        rotateCCW: 270,
      };
  }
}
