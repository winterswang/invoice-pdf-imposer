import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument } from 'pdf-lib';
import {
  computeSavedAreaPercent,
  computeVisualCropRect,
  detectContentPixelBounds,
  normalizeRotation,
  visualCropToPdfBox,
} from './crop';
import type { InvoicePageItem, PdfBoundingBox, SourceDocument } from './types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export interface AnalyzePdfOptions {
  cropPaddingMm: number;
  /** Target max pixel edge for auto-crop analysis & UI thumbnail */
  renderMaxEdgePx?: number;
}

export interface AnalyzedPdfResult {
  sourceDoc: SourceDocument;
  pages: InvoicePageItem[];
}

/**
 * Parses a PDF file 100% locally in the browser:
 * 1. Reads exact page boxes & intrinsic rotations with pdf-lib
 * 2. Renders each page to an offscreen Canvas via pdfjs-dist
 * 3. Detects non-white pixel bounds and computes vector crop boxes + preview data URLs
 */
export async function analyzePdfDocument(
  name: string,
  rawBytes: Uint8Array,
  options: AnalyzePdfOptions,
): Promise<AnalyzedPdfResult> {
  // Keep an independent copy for pdf-lib so pdf.js worker transfer never detaches it
  const safeBytes = new Uint8Array(rawBytes);
  const libDoc = await PDFDocument.load(safeBytes, { ignoreEncryption: true });
  const pageCount = libDoc.getPageCount();

  const docId = nextId('doc');
  const sourceDoc: SourceDocument = {
    id: docId,
    name,
    bytes: safeBytes,
    pageCount,
    fileSize: safeBytes.byteLength,
  };

  const loadingTask = pdfjsLib.getDocument({
    data: safeBytes.slice(),
    // Avoid remote font/cMap fetches to stay 100% offline/local
    useSystemFonts: true,
    isEvalSupported: false,
  });

  const pdfJsDoc = await loadingTask.promise;
  const maxEdge = options.renderMaxEdgePx ?? 720;
  const pages: InvoicePageItem[] = [];

  try {
    for (let i = 0; i < pageCount; i++) {
      const libPage = libDoc.getPage(i);
      const cropBoxRaw = libPage.getCropBox();
      const fullBox: PdfBoundingBox = {
        left: cropBoxRaw.x,
        bottom: cropBoxRaw.y,
        right: cropBoxRaw.x + cropBoxRaw.width,
        top: cropBoxRaw.y + cropBoxRaw.height,
      };
      const intrinsicRotationCW = normalizeRotation(libPage.getRotation().angle);

      const unrotatedW = fullBox.right - fullBox.left;
      const unrotatedH = fullBox.top - fullBox.bottom;
      const visualW =
        intrinsicRotationCW === 90 || intrinsicRotationCW === 270 ? unrotatedH : unrotatedW;
      const visualH =
        intrinsicRotationCW === 90 || intrinsicRotationCW === 270 ? unrotatedW : unrotatedH;

      const jsPage = await pdfJsDoc.getPage(i + 1);
      const baseViewport = jsPage.getViewport({ scale: 1 });
      const longest = Math.max(baseViewport.width, baseViewport.height, 1);
      const scale = Math.min(2, maxEdge / longest);
      const viewport = jsPage.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        throw new Error('Could not acquire 2D canvas context for local PDF rendering');
      }

      // Fill white background so transparent PDFs are evaluated uniformly
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await jsPage.render({
        canvasContext: ctx,
        viewport,
      }).promise;

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const pixelBounds = detectContentPixelBounds(imageData.data, canvas.width, canvas.height, {
        whiteThreshold: 244,
        stride: 2,
      });

      const visualCropRect = computeVisualCropRect(
        pixelBounds,
        canvas.width,
        canvas.height,
        visualW,
        visualH,
        options.cropPaddingMm,
      );

      const croppedBox = visualCropToPdfBox(fullBox, visualCropRect, intrinsicRotationCW);
      const croppedWidthPt = Math.max(1, visualW * visualCropRect.width);
      const croppedHeightPt = Math.max(1, visualH * visualCropRect.height);
      const savedAreaPercent = computeSavedAreaPercent(visualCropRect);

      const previewDataUrl = canvas.toDataURL('image/png');
      jsPage.cleanup();

      pages.push({
        id: nextId('page'),
        docId,
        docName: name,
        pageIndex: i,
        pageCount,
        originalWidthPt: visualW,
        originalHeightPt: visualH,
        intrinsicRotationCW,
        fullBox,
        croppedBox,
        visualCropRect,
        croppedWidthPt,
        croppedHeightPt,
        savedAreaPercent,
        autoCrop: true,
        userRotationCW: 0,
        previewDataUrl,
        previewWidth: canvas.width,
        previewHeight: canvas.height,
      });
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  return { sourceDoc, pages };
}

/**
 * Recomputes croppedBox and visualCropRect padding when user adjusts cropPaddingMm,
 * without re-rendering the PDF from scratch — uses cached preview image data.
 */
export async function recomputeItemCropPadding(
  item: InvoicePageItem,
  cropPaddingMm: number,
): Promise<InvoicePageItem> {
  const img = await loadImageElement(item.previewDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return item;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const pixelBounds = detectContentPixelBounds(imageData.data, canvas.width, canvas.height, {
    whiteThreshold: 244,
    stride: 2,
  });

  const visualCropRect = computeVisualCropRect(
    pixelBounds,
    canvas.width,
    canvas.height,
    item.originalWidthPt,
    item.originalHeightPt,
    cropPaddingMm,
  );
  const croppedBox = visualCropToPdfBox(item.fullBox, visualCropRect, item.intrinsicRotationCW);

  return {
    ...item,
    visualCropRect,
    croppedBox,
    croppedWidthPt: Math.max(1, item.originalWidthPt * visualCropRect.width),
    croppedHeightPt: Math.max(1, item.originalHeightPt * visualCropRect.height),
    savedAreaPercent: computeSavedAreaPercent(visualCropRect),
  };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}
