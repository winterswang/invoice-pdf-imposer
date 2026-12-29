import type { ImpositionSettings, SheetPlan } from '../core/types';

const imageCache = new Map<string, Promise<HTMLImageElement>>();

function getCachedImage(id: string, dataUrl: string): Promise<HTMLImageElement> {
  const existing = imageCache.get(id);
  if (existing) return existing;

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = dataUrl;
  });
  imageCache.set(id, promise);
  return promise;
}

export function clearPreviewImageCache(ids?: string[]): void {
  if (!ids) {
    imageCache.clear();
    return;
  }
  for (const id of ids) {
    imageCache.delete(id);
  }
}

/**
 * Renders a single A4 SheetPlan onto a crisp HiDPI canvas matching the exact
 * PDF export layout (margins, auto-crop region, rotation, dashed cut lines, footer).
 */
export async function renderSheetPreviewCanvas(
  canvas: HTMLCanvasElement,
  plan: SheetPlan,
  totalSheets: number,
  settings: ImpositionSettings,
): Promise<void> {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const logicalWidth = plan.widthPt > plan.heightPt ? 840 : 620;
  const ptToPx = logicalWidth / plan.widthPt;
  const logicalHeight = Math.round(plan.heightPt * ptToPx);

  canvas.width = Math.round(logicalWidth * dpr);
  canvas.height = Math.round(logicalHeight * dpr);

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  // Paper background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);

  // Subtle slot outlines for empty/visual reference
  for (const placement of plan.placements) {
    const { item } = placement;
    const img = await getCachedImage(item.id, item.previewDataUrl);

    const useCrop = settings.autoCropEnabled && item.autoCrop;
    const crop = useCrop ? item.visualCropRect : { x: 0, y: 0, width: 1, height: 1 };

    const sx = crop.x * img.naturalWidth;
    const sy = crop.y * img.naturalHeight;
    const sw = Math.max(1, crop.width * img.naturalWidth);
    const sh = Math.max(1, crop.height * img.naturalHeight);

    // Convert PDF bottom-left coordinates to Canvas top-left coordinates
    const dx = placement.drawX * ptToPx;
    const dy = (plan.heightPt - placement.drawY - placement.drawHeight) * ptToPx;
    const dw = placement.drawWidth * ptToPx;
    const dh = placement.drawHeight * ptToPx;

    ctx.save();
    ctx.translate(dx + dw / 2, dy + dh / 2);
    if (placement.previewRotationCW !== 0) {
      ctx.rotate((placement.previewRotationCW * Math.PI) / 180);
    }

    const swapped = placement.previewRotationCW === 90 || placement.previewRotationCW === 270;
    const targetW = swapped ? dh : dw;
    const targetH = swapped ? dw : dh;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, sw, sh, -targetW / 2, -targetH / 2, targetW, targetH);
    ctx.restore();
  }

  // Dashed cut lines
  if (settings.showCutLines && plan.cutLines.length > 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.55)';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 5]);
    for (const line of plan.cutLines) {
      ctx.beginPath();
      ctx.moveTo(line.x1 * ptToPx, (plan.heightPt - line.y1) * ptToPx);
      ctx.lineTo(line.x2 * ptToPx, (plan.heightPt - line.y2) * ptToPx);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Page footer number
  if (settings.showPageNumbers) {
    ctx.save();
    ctx.fillStyle = '#64748b';
    ctx.font = '11px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${plan.sheetIndex + 1} / ${totalSheets}`, logicalWidth / 2, logicalHeight - 6);
    ctx.restore();
  }

  ctx.restore();
}
