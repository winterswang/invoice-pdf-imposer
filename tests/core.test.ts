import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  computeSavedAreaPercent,
  computeVisualCropRect,
  detectContentPixelBounds,
  visualCropToPdfBox,
} from '../src/core/crop';
import { generateImposedPdf } from '../src/core/impose';
import {
  A4_PORTRAIT_HEIGHT_PT,
  A4_PORTRAIT_WIDTH_PT,
  buildSheetPlans,
  computePdfLibDrawTransform,
} from '../src/core/layout';
import { DEFAULT_SAMPLE_SPECS, createSampleInvoicePdf } from '../src/core/sampleInvoices';
import type {
  ImpositionSettings,
  InvoicePageItem,
  RotationDegrees,
  SourceDocument,
} from '../src/core/types';

function makeRgbaCanvas(
  w: number,
  h: number,
  rect?: { x: number; y: number; w: number; h: number },
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  // Fill pure white opaque background
  buf.fill(255);
  if (rect) {
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      for (let x = rect.x; x < rect.x + rect.w; x++) {
        const idx = (y * w + x) * 4;
        buf[idx] = 20;
        buf[idx + 1] = 30;
        buf[idx + 2] = 40;
        buf[idx + 3] = 255;
      }
    }
  }
  return buf;
}

describe('crop detection & coordinate transforms', () => {
  it('detects tight non-white pixel bounds accurately', () => {
    const rgba = makeRgbaCanvas(200, 100, { x: 40, y: 20, w: 100, h: 50 });
    const bounds = detectContentPixelBounds(rgba, 200, 100, { stride: 1 });
    expect(bounds.empty).toBe(false);
    expect(bounds.minX).toBe(40);
    expect(bounds.minY).toBe(20);
    expect(bounds.maxX).toBe(139);
    expect(bounds.maxY).toBe(69);
  });

  it('falls back safely on an all-white blank page', () => {
    const rgba = makeRgbaCanvas(120, 120);
    const bounds = detectContentPixelBounds(rgba, 120, 120, { stride: 2 });
    expect(bounds.empty).toBe(true);
    const rect = computeVisualCropRect(bounds, 120, 120, 595, 842, 3);
    expect(rect).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(computeSavedAreaPercent(rect)).toBe(0);
  });

  it('applies safety padding and clamps inside [0, 1]', () => {
    const rgba = makeRgbaCanvas(200, 200, { x: 50, y: 40, w: 100, h: 80 });
    const bounds = detectContentPixelBounds(rgba, 200, 200, { stride: 1 });
    const rect = computeVisualCropRect(bounds, 200, 200, 600, 600, 5);
    expect(rect.x).toBeLessThan(0.25);
    expect(rect.y).toBeLessThan(0.2);
    expect(rect.x + rect.width).toBeGreaterThan(0.75);
    expect(rect.y + rect.height).toBeGreaterThan(0.6);
    expect(computeSavedAreaPercent(rect)).toBeGreaterThan(50);
  });

  it('maps visual crop rect to unrotated PDF user space across 0/90/180/270 rotations', () => {
    const fullBox = { left: 10, bottom: 20, right: 210, top: 120 }; // 200 × 100
    // Top-left quadrant of visual page: x in [0, 0.5], y in [0, 0.25]
    const visualCrop = { x: 0, y: 0, width: 0.5, height: 0.25 };

    // 0°: top-left in PDF is left half (u in [0, 0.5]), top quarter (v in [0.75, 1])
    const box0 = visualCropToPdfBox(fullBox, visualCrop, 0);
    expect(box0.left).toBeCloseTo(10);
    expect(box0.right).toBeCloseTo(110);
    expect(box0.bottom).toBeCloseTo(95);
    expect(box0.top).toBeCloseTo(120);

    // 90° CW: visual top-left corresponds to unrotated bottom-left (u in [0, 0.25], v in [0, 0.5])
    const box90 = visualCropToPdfBox(fullBox, visualCrop, 90);
    expect(box90.left).toBeCloseTo(10);
    expect(box90.right).toBeCloseTo(60);
    expect(box90.bottom).toBeCloseTo(20);
    expect(box90.top).toBeCloseTo(70);

    // 180°: visual top-left corresponds to unrotated bottom-right (u in [0.5, 1], v in [0, 0.25])
    const box180 = visualCropToPdfBox(fullBox, visualCrop, 180);
    expect(box180.left).toBeCloseTo(110);
    expect(box180.right).toBeCloseTo(210);
    expect(box180.bottom).toBeCloseTo(20);
    expect(box180.top).toBeCloseTo(45);

    // 270° CW: visual top-left corresponds to unrotated top-right (u in [0.75, 1], v in [0.5, 1])
    const box270 = visualCropToPdfBox(fullBox, visualCrop, 270);
    expect(box270.left).toBeCloseTo(160);
    expect(box270.right).toBeCloseTo(210);
    expect(box270.bottom).toBeCloseTo(70);
    expect(box270.top).toBeCloseTo(120);
  });
});

describe('layout engine & PDF rotation transforms', () => {
  it('places all 4 corners exactly inside the target box for every rotation', () => {
    const drawX = 120;
    const drawY = 85;
    const drawWidth = 240;
    const drawHeight = 140;

    const rotations: RotationDegrees[] = [0, 90, 180, 270];
    for (const cw of rotations) {
      const t = computePdfLibDrawTransform(drawX, drawY, drawWidth, drawHeight, cw);
      const rad = (t.rotateCCW * Math.PI) / 180;
      const cos = Math.round(Math.cos(rad));
      const sin = Math.round(Math.sin(rad));

      const localCorners: Array<[number, number]> = [
        [0, 0],
        [t.width, 0],
        [0, t.height],
        [t.width, t.height],
      ];

      const xs: number[] = [];
      const ys: number[] = [];
      for (const [u, v] of localCorners) {
        xs.push(t.x + u * cos - v * sin);
        ys.push(t.y + u * sin + v * cos);
      }

      expect(Math.min(...xs)).toBeCloseTo(drawX, 5);
      expect(Math.max(...xs)).toBeCloseTo(drawX + drawWidth, 5);
      expect(Math.min(...ys)).toBeCloseTo(drawY, 5);
      expect(Math.max(...ys)).toBeCloseTo(drawY + drawHeight, 5);
    }
  });

  it('auto-rotates narrow/tall invoices to maximize scale inside landscape cells', () => {
    const tallItem: InvoicePageItem = {
      id: 'item-1',
      docId: 'doc-1',
      docName: 'tall.pdf',
      pageIndex: 0,
      pageCount: 1,
      originalWidthPt: 200,
      originalHeightPt: 400,
      intrinsicRotationCW: 0,
      fullBox: { left: 0, bottom: 0, right: 200, top: 400 },
      croppedBox: { left: 0, bottom: 0, right: 200, top: 400 },
      visualCropRect: { x: 0, y: 0, width: 1, height: 1 },
      croppedWidthPt: 200,
      croppedHeightPt: 400,
      savedAreaPercent: 0,
      autoCrop: true,
      userRotationCW: 0,
      previewDataUrl: '',
      previewWidth: 200,
      previewHeight: 400,
    };

    const settings: ImpositionSettings = {
      preset: '2up',
      orientation: 'portrait', // cells are wide horizontal halves
      marginMm: 10,
      gapMm: 6,
      cropPaddingMm: 3,
      autoCropEnabled: true,
      autoRotateToFit: true,
      showCutLines: true,
      showPageNumbers: false,
    };

    const plans = buildSheetPlans([tallItem], settings);
    expect(plans).toHaveLength(1);
    expect(plans[0].placements[0].autoRotationCW).toBe(90);
    expect(plans[0].cutLines).toHaveLength(1);
  });
});

describe('end-to-end vector PDF imposition with pdf-lib', () => {
  it('imposes 4 synthetic invoices into 1 landscape A4 4-up PDF and 2 portrait A4 2-up pages', async () => {
    const sources = new Map<string, SourceDocument>();
    const items: InvoicePageItem[] = [];

    for (let i = 0; i < DEFAULT_SAMPLE_SPECS.length; i++) {
      const spec = DEFAULT_SAMPLE_SPECS[i];
      const bytes = await createSampleInvoicePdf(spec);
      const docId = `sample-${i}`;
      sources.set(docId, {
        id: docId,
        name: spec.filename,
        bytes,
        pageCount: 1,
        fileSize: bytes.byteLength,
      });

      items.push({
        id: `page-${i}`,
        docId,
        docName: spec.filename,
        pageIndex: 0,
        pageCount: 1,
        originalWidthPt: spec.pageWidth,
        originalHeightPt: spec.pageHeight,
        intrinsicRotationCW: 0,
        fullBox: { left: 0, bottom: 0, right: spec.pageWidth, top: spec.pageHeight },
        croppedBox: {
          left: spec.cardX - 6,
          bottom: spec.cardY - 6,
          right: spec.cardX + spec.cardW + 6,
          top: spec.cardY + spec.cardH + 6,
        },
        visualCropRect: {
          x: (spec.cardX - 6) / spec.pageWidth,
          y: (spec.pageHeight - (spec.cardY + spec.cardH + 6)) / spec.pageHeight,
          width: (spec.cardW + 12) / spec.pageWidth,
          height: (spec.cardH + 12) / spec.pageHeight,
        },
        croppedWidthPt: spec.cardW + 12,
        croppedHeightPt: spec.cardH + 12,
        savedAreaPercent: 45,
        autoCrop: true,
        userRotationCW: 0,
        previewDataUrl: '',
        previewWidth: 100,
        previewHeight: 100,
      });
    }

    // 4-up landscape A4 -> 1 page
    const res4up = await generateImposedPdf(items, sources, {
      preset: '4up',
      orientation: 'landscape',
      marginMm: 8,
      gapMm: 6,
      cropPaddingMm: 3,
      autoCropEnabled: true,
      autoRotateToFit: true,
      showCutLines: true,
      showPageNumbers: true,
    });

    expect(res4up.sheetCount).toBe(1);
    expect(res4up.pdfBytes.byteLength).toBeGreaterThan(1000);
    const parsed4up = await PDFDocument.load(res4up.pdfBytes);
    expect(parsed4up.getPageCount()).toBe(1);
    const size4up = parsed4up.getPage(0).getSize();
    expect(size4up.width).toBeCloseTo(A4_PORTRAIT_HEIGHT_PT, 1);
    expect(size4up.height).toBeCloseTo(A4_PORTRAIT_WIDTH_PT, 1);

    // 2-up portrait A4 -> 2 pages
    const res2up = await generateImposedPdf(items, sources, {
      preset: '2up',
      orientation: 'portrait',
      marginMm: 8,
      gapMm: 6,
      cropPaddingMm: 3,
      autoCropEnabled: true,
      autoRotateToFit: true,
      showCutLines: true,
      showPageNumbers: false,
    });

    expect(res2up.sheetCount).toBe(2);
    const parsed2up = await PDFDocument.load(res2up.pdfBytes);
    expect(parsed2up.getPageCount()).toBe(2);
    const size2up = parsed2up.getPage(0).getSize();
    expect(size2up.width).toBeCloseTo(A4_PORTRAIT_WIDTH_PT, 1);
    expect(size2up.height).toBeCloseTo(A4_PORTRAIT_HEIGHT_PT, 1);
  });
});
