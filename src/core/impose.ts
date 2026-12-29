import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { buildSheetPlans, computePdfLibDrawTransform } from './layout';
import type { ImpositionSettings, InvoicePageItem, SheetPlan, SourceDocument } from './types';

export interface ImposeResult {
  pdfBytes: Uint8Array;
  sheetCount: number;
  plans: SheetPlan[];
}

/**
 * Generates a vector-preserving A4 imposed PDF entirely in memory.
 * Uses pdf-lib `embedPage` with exact bounding boxes so text, QR codes,
 * and invoice stamps stay crisp vectors without rasterization.
 */
export async function generateImposedPdf(
  items: InvoicePageItem[],
  sourcesById: Map<string, SourceDocument>,
  settings: ImpositionSettings,
): Promise<ImposeResult> {
  const plans = buildSheetPlans(items, settings);
  const outDoc = await PDFDocument.create();

  outDoc.setTitle('InvoiceGrid - A4 Imposed Invoices');
  outDoc.setCreator('InvoiceGrid (100% Local Browser PDF Imposer)');
  outDoc.setProducer('pdf-lib');

  if (plans.length === 0) {
    const emptyBytes = await outDoc.save();
    return { pdfBytes: emptyBytes, sheetCount: 0, plans: [] };
  }

  // Load each referenced source PDF document once
  const loadedDocs = new Map<string, PDFDocument>();
  for (const item of items) {
    if (!loadedDocs.has(item.docId)) {
      const src = sourcesById.get(item.docId);
      if (!src) {
        throw new Error(`Missing source PDF bytes for document "${item.docName}" (${item.docId})`);
      }
      const parsed = await PDFDocument.load(src.bytes, { ignoreEncryption: true });
      loadedDocs.set(item.docId, parsed);
    }
  }

  const footerFont = settings.showPageNumbers
    ? await outDoc.embedFont(StandardFonts.Helvetica)
    : null;

  for (const plan of plans) {
    const outPage = outDoc.addPage([plan.widthPt, plan.heightPt]);

    for (const placement of plan.placements) {
      const { item } = placement;
      const srcDoc = loadedDocs.get(item.docId)!;
      const srcPage = srcDoc.getPage(item.pageIndex);

      const useCrop = settings.autoCropEnabled && item.autoCrop;
      const box = useCrop ? item.croppedBox : item.fullBox;

      const embedded = await outDoc.embedPage(srcPage, {
        left: box.left,
        bottom: box.bottom,
        right: box.right,
        top: box.top,
      });

      const transform = computePdfLibDrawTransform(
        placement.drawX,
        placement.drawY,
        placement.drawWidth,
        placement.drawHeight,
        placement.totalPdfRotationCW,
      );

      outPage.drawPage(embedded, {
        x: transform.x,
        y: transform.y,
        width: transform.width,
        height: transform.height,
        rotate: degrees(transform.rotateCCW),
      });
    }

    // Subtle dashed cutting guide lines between slots
    if (settings.showCutLines && plan.cutLines.length > 0) {
      for (const line of plan.cutLines) {
        outPage.drawLine({
          start: { x: line.x1, y: line.y1 },
          end: { x: line.x2, y: line.y2 },
          thickness: 0.6,
          color: rgb(0.65, 0.7, 0.76),
          dashArray: [4, 4],
          opacity: 0.85,
        });
      }
    }

    if (footerFont && settings.showPageNumbers) {
      const label = `${plan.sheetIndex + 1} / ${plans.length}`;
      const fontSize = 8;
      const textWidth = footerFont.widthOfTextAtSize(label, fontSize);
      outPage.drawText(label, {
        x: (plan.widthPt - textWidth) / 2,
        y: 10,
        size: fontSize,
        font: footerFont,
        color: rgb(0.48, 0.52, 0.58),
      });
    }
  }

  const pdfBytes = await outDoc.save();
  return {
    pdfBytes,
    sheetCount: plans.length,
    plans,
  };
}
