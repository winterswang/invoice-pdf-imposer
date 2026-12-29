export type GridPreset = '4up' | '2up' | '1up' | '6up';
export type SheetOrientation = 'portrait' | 'landscape';
export type RotationDegrees = 0 | 90 | 180 | 270;

export interface PdfBoundingBox {
  /** Left edge in unrotated PDF user space (pt) */
  left: number;
  /** Bottom edge in unrotated PDF user space (pt) */
  bottom: number;
  /** Right edge in unrotated PDF user space (pt) */
  right: number;
  /** Top edge in unrotated PDF user space (pt) */
  top: number;
}

export interface NormalizedCropRect {
  /** Normalized 0..1 from top-left of rendered visual page */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PixelBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  empty: boolean;
}

export interface SourceDocument {
  id: string;
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  fileSize: number;
}

export interface InvoicePageItem {
  id: string;
  docId: string;
  docName: string;
  /** 0-based page index in source PDF */
  pageIndex: number;
  pageCount: number;
  /** Visual upright dimensions in PDF points (after intrinsic PDF rotation) */
  originalWidthPt: number;
  originalHeightPt: number;
  /** Source PDF /Rotate angle (clockwise: 0 | 90 | 180 | 270) */
  intrinsicRotationCW: RotationDegrees;
  /** Full page box in unrotated PDF user space */
  fullBox: PdfBoundingBox;
  /** Auto-detected cropped box in unrotated PDF user space (with padding) */
  croppedBox: PdfBoundingBox;
  /** Normalized visual crop rect (0..1 on rendered upright preview canvas) */
  visualCropRect: NormalizedCropRect;
  /** Cropped visual dimensions in PDF points (after intrinsic rotation) */
  croppedWidthPt: number;
  croppedHeightPt: number;
  /** Percentage of area trimmed (0..100) */
  savedAreaPercent: number;
  /** Whether auto-crop is enabled for this specific item */
  autoCrop: boolean;
  /** Extra user clockwise rotation */
  userRotationCW: RotationDegrees;
  /** Rendered data URL of full upright page (cached for instant UI preview) */
  previewDataUrl: string;
  previewWidth: number;
  previewHeight: number;
}

export interface ImpositionSettings {
  preset: GridPreset;
  orientation: SheetOrientation;
  /** Outer page margin in millimeters */
  marginMm: number;
  /** Gap between grid cells in millimeters */
  gapMm: number;
  /** Extra safety padding around detected content in millimeters */
  cropPaddingMm: number;
  /** Global auto-crop master switch */
  autoCropEnabled: boolean;
  /** Automatically rotate items by 90 deg when it gives larger scale in the cell */
  autoRotateToFit: boolean;
  /** Draw dashed cut guide lines between grid cells */
  showCutLines: boolean;
  /** Draw subtle page number footer */
  showPageNumbers: boolean;
}

export interface PlacedItem {
  item: InvoicePageItem;
  slotIndex: number;
  row: number;
  col: number;
  /** Slot outer bounds in PDF points (origin bottom-left) */
  cellX: number;
  cellY: number;
  cellWidth: number;
  cellHeight: number;
  /** Placed invoice final visual box in PDF points (origin bottom-left) */
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
  /** Extra auto-rotation chosen by layout engine (0 or 90 CW) */
  autoRotationCW: RotationDegrees;
  /** Total clockwise rotation to apply to unrotated PDF stream */
  totalPdfRotationCW: RotationDegrees;
  /** Total clockwise rotation to apply to upright preview image */
  previewRotationCW: RotationDegrees;
  /** Scale factor from source pt to target pt */
  scale: number;
}

export interface CutLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SheetPlan {
  sheetIndex: number;
  widthPt: number;
  heightPt: number;
  rows: number;
  cols: number;
  placements: PlacedItem[];
  cutLines: CutLine[];
}
