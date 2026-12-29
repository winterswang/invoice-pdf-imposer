import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface SampleInvoiceSpec {
  filename: string;
  invoiceNo: string;
  date: string;
  vendor: string;
  category: string;
  amount: string;
  tax: string;
  total: string;
  /** Page dimensions in pt — intentionally includes realistic excess whitespace */
  pageWidth: number;
  pageHeight: number;
  /** Where the invoice card sits inside the page (bottom-left origin) */
  cardX: number;
  cardY: number;
  cardW: number;
  cardH: number;
  accent: [number, number, number];
}

export const DEFAULT_SAMPLE_SPECS: SampleInvoiceSpec[] = [
  {
    filename: 'INV-2026-CloudHosting.pdf',
    invoiceNo: '263120000008492101',
    date: '2026-12-12',
    vendor: 'CLOUD COMPUTE SERVICES CO., LTD',
    category: 'Cloud Server & Bandwidth Subscription',
    amount: '420.00',
    tax: '25.20',
    total: '445.20',
    pageWidth: 595,
    pageHeight: 842,
    cardX: 48,
    cardY: 430,
    cardW: 499,
    cardH: 315,
    accent: [0.68, 0.16, 0.16],
  },
  {
    filename: 'INV-2026-HighSpeedRail.pdf',
    invoiceNo: '261120000004190822',
    date: '2026-12-18',
    vendor: 'CHINA RAILWAY E-TICKET',
    category: 'Shanghai Hongqiao -> Hangzhou East (G7511)',
    amount: '66.97',
    tax: '6.03',
    total: '73.00',
    pageWidth: 595,
    pageHeight: 842,
    cardX: 64,
    cardY: 470,
    cardW: 467,
    cardH: 270,
    accent: [0.11, 0.37, 0.65],
  },
  {
    filename: 'INV-2026-TeamLunch.pdf',
    invoiceNo: '264420000009120355',
    date: '2026-12-22',
    vendor: 'BISTRO HARBOR DINING LTD',
    category: 'Catering & Client Hospitality',
    amount: '298.11',
    tax: '17.89',
    total: '316.00',
    pageWidth: 612,
    pageHeight: 420,
    cardX: 52,
    cardY: 54,
    cardW: 508,
    cardH: 312,
    accent: [0.14, 0.47, 0.34],
  },
  {
    filename: 'INV-2026-OfficeSupplies.pdf',
    invoiceNo: '263320000006732904',
    date: '2026-12-27',
    vendor: 'METRO STATIONERY & PRINT',
    category: 'A4 Paper, Toner Cartridge & Folders',
    amount: '166.37',
    tax: '21.63',
    total: '188.00',
    pageWidth: 595,
    pageHeight: 842,
    cardX: 44,
    cardY: 120,
    cardW: 507,
    cardH: 318,
    accent: [0.55, 0.25, 0.62],
  },
];

/**
 * Generates realistic synthetic e-invoice PDFs locally in memory (zero network)
 * with generous A4 whitespace margins so users can test auto-crop + 4-up imposition immediately.
 */
export async function createSampleInvoicePdf(spec: SampleInvoiceSpec): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([spec.pageWidth, spec.pageHeight]);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await doc.embedFont(StandardFonts.Courier);

  const [ar, ag, ab] = spec.accent;
  const accentColor = rgb(ar, ag, ab);
  const ink = rgb(0.14, 0.16, 0.2);
  const muted = rgb(0.42, 0.46, 0.52);
  const borderLight = rgb(0.82, 0.85, 0.89);

  const { cardX: x, cardY: y, cardW: w, cardH: h } = spec;

  // Outer invoice border
  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    borderColor: accentColor,
    borderWidth: 1.5,
    color: rgb(1, 1, 1),
  });

  // Top header band
  page.drawLine({
    start: { x: x + 16, y: y + h - 54 },
    end: { x: x + w - 16, y: y + h - 54 },
    thickness: 1.2,
    color: accentColor,
  });

  page.drawText('ELECTRONIC VAT INVOICE (DEMO)', {
    x: x + 18,
    y: y + h - 30,
    size: 13,
    font: fontBold,
    color: accentColor,
  });

  page.drawText(`No. ${spec.invoiceNo}`, {
    x: x + w - 190,
    y: y + h - 26,
    size: 8.5,
    font: fontMono,
    color: ink,
  });

  page.drawText(`Issue Date: ${spec.date}`, {
    x: x + w - 190,
    y: y + h - 41,
    size: 8.5,
    font: fontRegular,
    color: muted,
  });

  // Oval tax seal illustration
  page.drawEllipse({
    x: x + w / 2,
    y: y + h - 28,
    xScale: 34,
    yScale: 16,
    borderColor: accentColor,
    borderWidth: 1.2,
    opacity: 0.72,
  });
  page.drawText('E-TAX SEAL', {
    x: x + w / 2 - 23,
    y: y + h - 31,
    size: 7,
    font: fontBold,
    color: accentColor,
    opacity: 0.8,
  });

  // Vendor & Buyer box
  const infoTop = y + h - 68;
  page.drawText('SELLER:', {
    x: x + 18,
    y: infoTop,
    size: 8,
    font: fontBold,
    color: muted,
  });
  page.drawText(spec.vendor, {
    x: x + 64,
    y: infoTop,
    size: 9.5,
    font: fontBold,
    color: ink,
  });

  page.drawText('BUYER:', {
    x: x + 18,
    y: infoTop - 18,
    size: 8,
    font: fontBold,
    color: muted,
  });
  page.drawText('LOCAL BROWSER REIMBURSEMENT DEMO', {
    x: x + 64,
    y: infoTop - 18,
    size: 9,
    font: fontRegular,
    color: ink,
  });

  // Line items table
  const tableY = y + 74;
  const tableH = Math.max(84, h - 184);
  page.drawRectangle({
    x: x + 16,
    y: tableY,
    width: w - 32,
    height: tableH,
    borderColor: borderLight,
    borderWidth: 1,
  });

  page.drawLine({
    start: { x: x + 16, y: tableY + tableH - 22 },
    end: { x: x + w - 16, y: tableY + tableH - 22 },
    thickness: 0.8,
    color: borderLight,
  });

  page.drawText('ITEM DESCRIPTION', {
    x: x + 24,
    y: tableY + tableH - 15,
    size: 8,
    font: fontBold,
    color: muted,
  });
  page.drawText('AMOUNT (CNY)', {
    x: x + w - 162,
    y: tableY + tableH - 15,
    size: 8,
    font: fontBold,
    color: muted,
  });
  page.drawText('TAX (CNY)', {
    x: x + w - 82,
    y: tableY + tableH - 15,
    size: 8,
    font: fontBold,
    color: muted,
  });

  page.drawText(spec.category, {
    x: x + 24,
    y: tableY + tableH - 44,
    size: 10,
    font: fontRegular,
    color: ink,
  });
  page.drawText(spec.amount, {
    x: x + w - 154,
    y: tableY + tableH - 44,
    size: 10,
    font: fontMono,
    color: ink,
  });
  page.drawText(spec.tax, {
    x: x + w - 76,
    y: tableY + tableH - 44,
    size: 10,
    font: fontMono,
    color: ink,
  });

  // Simulated QR block at bottom-left of card
  const qrSize = 44;
  const qrX = x + 18;
  const qrY = y + 18;
  page.drawRectangle({
    x: qrX,
    y: qrY,
    width: qrSize,
    height: qrSize,
    borderColor: ink,
    borderWidth: 1,
  });
  for (let gx = 0; gx < 5; gx++) {
    for (let gy = 0; gy < 5; gy++) {
      if ((gx + gy * 3 + spec.invoiceNo.charCodeAt(gx)) % 2 === 0) {
        page.drawRectangle({
          x: qrX + 4 + gx * 7.2,
          y: qrY + 4 + gy * 7.2,
          width: 5.5,
          height: 5.5,
          color: ink,
        });
      }
    }
  }

  // Total footer
  page.drawText('TOTAL AMOUNT (TAX INCLUDED):', {
    x: x + 78,
    y: y + 40,
    size: 8.5,
    font: fontBold,
    color: muted,
  });
  page.drawText(`CNY ${spec.total}`, {
    x: x + w - 120,
    y: y + 36,
    size: 14,
    font: fontBold,
    color: accentColor,
  });
  page.drawText('Generated 100% locally in your browser for testing auto-crop & A4 imposition.', {
    x: x + 78,
    y: y + 20,
    size: 7.5,
    font: fontRegular,
    color: muted,
  });

  return doc.save();
}

export async function createSampleInvoiceBatch(): Promise<
  Array<{ name: string; bytes: Uint8Array }>
> {
  const results: Array<{ name: string; bytes: Uint8Array }> = [];
  for (const spec of DEFAULT_SAMPLE_SPECS) {
    const bytes = await createSampleInvoicePdf(spec);
    results.push({ name: spec.filename, bytes });
  }
  return results;
}
