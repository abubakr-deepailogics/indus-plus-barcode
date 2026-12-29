import PDFDocument from "pdfkit";
import path from "node:path";

// pdfkit's built-in "standard" fonts (Helvetica etc.) read .afm metric files
// from node_modules at runtime — missing from serverless/standalone builds
// that don't ship non-.js node_modules files, causing ENOENT in production
// even though local dev works (see pdf-generation.service.ts). Embedding a
// real TTF sidesteps that entirely. Only a regular weight is embedded, so
// "bold" text below is faux-bolded by re-stroking the glyphs a hair over.
const FONT_PATH = path.join(process.cwd(), "src/assets/fonts/Roboto-Regular.ttf");
const BLACK = "#000000";
const CELL_PADDING = 3;

function boldText(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  options?: PDFKit.Mixins.TextOptions,
) {
  doc.text(text, x, y, options);
  doc.text(text, x + 0.3, y, options);
}

function cellText(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  width: number,
  options?: { bold?: boolean; align?: "left" | "center" | "right"; wrap?: boolean },
) {
  // pdfkit wraps whenever a width is given (lineBreak: false doesn't stop it);
  // ellipsis only applies with a height. Unless the caller sized the cell to
  // fit the wrapped text, clamp to one line so it can't spill into the next row.
  const cellOptions: PDFKit.Mixins.TextOptions = options?.wrap
    ? { width: width - CELL_PADDING * 2, align: options.align ?? "left" }
    : {
        width: width - CELL_PADDING * 2,
        align: options?.align ?? "left",
        height: doc.currentLineHeight(true),
        ellipsis: true,
      };
  if (options?.bold) {
    boldText(doc, text, x + CELL_PADDING, y + CELL_PADDING, cellOptions);
  } else {
    doc.text(text, x + CELL_PADDING, y + CELL_PADDING, cellOptions);
  }
}

export interface CorReportMeta {
  workOrder: string;
  saleOrderNo: string;
  customerName: string;
  styleCode: string;
  styleName: string;
  fabricCode: string;
  wash: string;
  willCutQty: number;
}

export interface CorReportBundleRow {
  cutNo: string;
  bundleNo: string;
  size: string;
  inseam: string;
  color: string;
  shade: string;
  shrinkage: string;
  // Cut Report's Marker No for this bundle (not its plies).
  markerNo: string;
  bundleQty: number;
}

// Unique N#: every bundle numbers its own pieces 1 to its quantity.
export function serialRangeLabel(row: Pick<CorReportBundleRow, "bundleQty">): string {
  return row.bundleQty > 0 ? `1 TO ${row.bundleQty}` : "—";
}

// Leading number of a cut ("12B1-2" → 12). Cuts order by it, but split cuts of
// one source cut (12C3, 12B1, 12C3-2, 12B1-2) keep the order they were entered /
// generated in — never regrouped alphabetically.
function cutPrefixNumber(cutNo: string): number {
  const match = /^\s*(\d+)/.exec(cutNo);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

// Stable: equal prefixes keep first-appearance (generation) order.
function compareCutsKeepingEntryOrder(a: string, b: string): number {
  const left = cutPrefixNumber(a);
  const right = cutPrefixNumber(b);
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function sortedCuts(rows: CorReportBundleRow[]): string[] {
  return [...new Set(rows.map((row) => row.cutNo))].sort(compareCutsKeepingEntryOrder);
}

// Plain-form layout matching the client's own "Cut Order Report" (IPL-CQR-
// 04-34): a bordered header block (W/O, Style, P/O / Buyer, Fabric / Will
// Cut Qty, Wash), then every Cut as its own 3-column group — Label | Value |
// Marker — repeating Cut#/Shrk/Shade rows, followed by a bordered
// B#/INSEAM/SIZE/UNIQUE N#/PCS/REMARKS bundle table. Inseam is per bundle, not
// per cut: one Cut can span several inseams (one Cut Planning row each), so a
// single header value would mislabel the other inseams' bundles.
// Groups sit side by side across the page, wrapping as needed.
const GROUP_HEADER_ROWS = 3;
const GROUP_WIDTH = 210;
const GROUP_GAP = 10;
const GROUP_ROW_HEIGHT = 13;
const DETAIL_ROW_HEIGHT = 12;
const LABEL_WIDTH = 46;
const MARKER_WIDTH = 40;
const VALUE_WIDTH = GROUP_WIDTH - LABEL_WIDTH - MARKER_WIDTH;

const DETAIL_COLS = [
  { label: "B#", width: 22 },
  { label: "INSEAM", width: 32 },
  { label: "SIZE", width: 36 },
  { label: "UNIQUE N#", width: 48 },
  { label: "PCS", width: 26 },
  // 46pt: REMARKS in 7pt bold is ~35pt plus cell padding.
  { label: "REMARKS", width: GROUP_WIDTH - 22 - 36 - 32 - 48 - 26 },
];

function drawCutGroup(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  cutNo: string,
  cutRows: CorReportBundleRow[],
  cumulativePcs: number | null,
) {
  const first = cutRows[0];
  doc.lineWidth(0.6).strokeColor(BLACK);
  doc.fontSize(7);

  const groupRows: Array<[string, string, string]> = [
    ["Cut #", cutNo, "MARKER"],
    ["Shrk", first.shrinkage || "—", first.markerNo || "—"],
    ["Shade", first.shade || "—", ""],
  ];
  groupRows.forEach(([label, value, marker], index) => {
    const rowY = y + index * GROUP_ROW_HEIGHT;
    doc.rect(x, rowY, LABEL_WIDTH, GROUP_ROW_HEIGHT).stroke();
    doc.rect(x + LABEL_WIDTH, rowY, VALUE_WIDTH, GROUP_ROW_HEIGHT).stroke();
    doc.rect(x + LABEL_WIDTH + VALUE_WIDTH, rowY, MARKER_WIDTH, GROUP_ROW_HEIGHT).stroke();
    cellText(doc, label, x, rowY, LABEL_WIDTH, { bold: true });
    cellText(doc, value, x + LABEL_WIDTH, rowY, VALUE_WIDTH, { align: "center" });
    cellText(doc, marker, x + LABEL_WIDTH + VALUE_WIDTH, rowY, MARKER_WIDTH, {
      bold: index === 0,
      align: "center",
    });
  });

  const detailTop = y + groupRows.length * GROUP_ROW_HEIGHT;
  let colX = x;
  DETAIL_COLS.forEach((col) => {
    doc.rect(colX, detailTop, col.width, DETAIL_ROW_HEIGHT).stroke();
    cellText(doc, col.label, colX, detailTop, col.width, { bold: true, align: "center" });
    colX += col.width;
  });

  // Two trailing rows with a single PCS entry each: running total up to and
  // including this box (blank for the first box), then this box's own total.
  const boxTotal = cutRows.reduce((sum, row) => sum + row.bundleQty, 0);
  const pcsColIndex = DETAIL_COLS.findIndex((col) => col.label === "PCS");
  const tableRows = [
    ...cutRows.map((row, index) => [String(index + 1), row.inseam || "—", row.size || "—", serialRangeLabel(row), String(row.bundleQty), ""]),
    DETAIL_COLS.map((_, i) => (i === pcsColIndex && cumulativePcs !== null ? String(cumulativePcs) : "")),
    DETAIL_COLS.map((_, i) => (i === pcsColIndex ? String(boxTotal) : "")),
  ];
  tableRows.forEach((values, index) => {
    const rowY = detailTop + DETAIL_ROW_HEIGHT * (index + 1);
    const isTotalRow = index >= cutRows.length;
    if (isTotalRow) {
      // Total rows: one full-width cell (no inner borders), value centred.
      doc.rect(x, rowY, GROUP_WIDTH, DETAIL_ROW_HEIGHT).stroke();
      cellText(doc, values[pcsColIndex], x, rowY, GROUP_WIDTH, { align: "center" });
      return;
    }
    let cx = x;
    DETAIL_COLS.forEach((col, colIndex) => {
      doc.rect(cx, rowY, col.width, DETAIL_ROW_HEIGHT).stroke();
      cellText(doc, values[colIndex], cx, rowY, col.width, { align: "center" });
      cx += col.width;
    });
  });
}

export async function generateCorSheetPdf(
  meta: CorReportMeta,
  rows: CorReportBundleRow[],
): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 24, font: FONT_PATH });
  doc.lineWidth(0.6).strokeColor(BLACK).fillColor(BLACK);
  const chunks: Buffer[] = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
  });

  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const bottom = doc.page.height - doc.page.margins.bottom;
  const contentWidth = right - left;

  function drawPageHeader() {
    doc.fontSize(14);
    boldText(doc, "CUT ORDER REPORT", left, doc.y, {
      align: "center",
      width: contentWidth,
      lineBreak: false,
    });
    doc.moveDown(0.8);

    // Three header rows, each split Label|Value|Label|Value, bordered —
    // same grid as the client's own form (W/O·Style·P/O / Buyer·Fabric /
    // Will Cut Qty·Wash).
    doc.fontSize(8);
    const minRowHeight = 16;
    const headerTop = doc.y;
    const col1 = contentWidth * 0.1;
    const col2 = contentWidth * 0.3;
    const col3 = contentWidth * 0.1;
    const col4 = contentWidth - col1 - col2 - col3;
    const headerRows: Array<[string, string, string, string]> = [
      ["W/O", meta.workOrder, "STYLE", [meta.styleCode, meta.styleName].filter(Boolean).join(" · ") || "—"],
      ["BUYER", meta.customerName || "—", "FABRIC", meta.fabricCode || "—"],
      ["WILL CUT QTY", meta.willCutQty ? String(meta.willCutQty) : "—", "WASH", meta.wash || "—"],
    ];
    // P/O rides along the first row, to the right of Style (matches the
    // original's A4:C4/D4:H4/I4:L4/M4:O4/P4:Q4/R4:S4 split).
    const poLabelWidth = 30;
    const poValueWidth = 50;

    let rowY = headerTop;
    headerRows.forEach(([label1, value1, label2, value2], index) => {
      const isFirstRow = index === 0;
      const valueWidth2 = isFirstRow ? col4 - poLabelWidth - poValueWidth : col4;
      // Long values (multi-item fabric, long style names) wrap, and the row
      // grows to fit them instead of overlapping the row below.
      const fit = (text: string, width: number) =>
        doc.heightOfString(text, { width: width - CELL_PADDING * 2 }) + CELL_PADDING * 2;
      const rowHeight = Math.max(
        minRowHeight,
        fit(label1, col1),
        fit(value1, col2),
        fit(label2, col3),
        fit(value2, valueWidth2),
        isFirstRow ? fit(meta.saleOrderNo || "—", poValueWidth) : 0,
      );

      doc.rect(left, rowY, col1, rowHeight).stroke();
      doc.rect(left + col1, rowY, col2, rowHeight).stroke();
      doc.rect(left + col1 + col2, rowY, col3, rowHeight).stroke();
      doc.rect(left + col1 + col2 + col3, rowY, valueWidth2, rowHeight).stroke();
      cellText(doc, label1, left, rowY, col1, { bold: true, wrap: true });
      cellText(doc, value1, left + col1, rowY, col2, { wrap: true });
      cellText(doc, label2, left + col1 + col2, rowY, col3, { bold: true, wrap: true });
      cellText(doc, value2, left + col1 + col2 + col3, rowY, valueWidth2, { wrap: true });

      if (isFirstRow) {
        const poX = left + col1 + col2 + col3 + valueWidth2;
        doc.rect(poX, rowY, poLabelWidth, rowHeight).stroke();
        doc.rect(poX + poLabelWidth, rowY, poValueWidth, rowHeight).stroke();
        cellText(doc, "P/O", poX, rowY, poLabelWidth, { bold: true, wrap: true });
        cellText(doc, meta.saleOrderNo || "—", poX + poLabelWidth, rowY, poValueWidth, { wrap: true });
      }
      rowY += rowHeight;
    });
    doc.y = rowY + 10;
  }

  drawPageHeader();

  const groupsPerRow = Math.max(1, Math.floor((contentWidth + GROUP_GAP) / (GROUP_WIDTH + GROUP_GAP)));
  const cutNos = sortedCuts(rows);
  const rowsByCut = new Map(cutNos.map((cutNo) => [cutNo, rows.filter((row) => row.cutNo === cutNo)]));

  // Running PCS total across boxes, in the same order they are drawn.
  const cumulativeByCut = new Map<string, number>();
  let runningPcs = 0;
  cutNos.forEach((cutNo) => {
    runningPcs += rowsByCut.get(cutNo)!.reduce((sum, row) => sum + row.bundleQty, 0);
    cumulativeByCut.set(cutNo, runningPcs);
  });

  for (let i = 0; i < cutNos.length; i += groupsPerRow) {
    const rowCuts = cutNos.slice(i, i + groupsPerRow);
    const maxBundles = Math.max(...rowCuts.map((cutNo) => rowsByCut.get(cutNo)!.length));
    const blockHeight = GROUP_HEADER_ROWS * GROUP_ROW_HEIGHT + (maxBundles + 3) * DETAIL_ROW_HEIGHT + GROUP_GAP;

    if (doc.y + blockHeight > bottom) {
      doc.addPage();
      doc.y = doc.page.margins.top;
      drawPageHeader();
    }

    const blockTop = doc.y;
    rowCuts.forEach((cutNo, groupIndex) => {
      const x = left + groupIndex * (GROUP_WIDTH + GROUP_GAP);
      drawCutGroup(doc, x, blockTop, cutNo, rowsByCut.get(cutNo)!, cutNo === cutNos[0] ? null : cumulativeByCut.get(cutNo)!);
    });
    doc.y = blockTop + blockHeight;
  }

  doc.end();
  return done;
}

// Bundling ticket layout copied from the client's "BUNDLING TICKETS.xlsx":
// each bundle gets one line of identical stickers (one per garment panel).
// Each sticker is a 2-column Label | Value grid with W/O, CUT, B, SIZE, IL,
// Sr, Q, Shd, Shk, and SIZE / Sr printed as black bands.
// ponytail: fixed 9 stickers per bundle row, sized to fit A4 landscape.
// Make it a per-style setting if panel counts differ between styles.
const STICKERS_PER_BUNDLE = 9;
const STICKER_GAP = 4;
const STICKER_LABEL_WIDTH = 20;
const STICKER_ROW_HEIGHT = 7;
const STICKER_BAND_HEIGHT = 9;
const BUNDLE_GAP = 6;

type StickerField = { label: string; value: string; band?: boolean; lead?: boolean };

function stickerFields(meta: CorReportMeta, row: CorReportBundleRow, cutSequence: number): StickerField[] {
  return [
    { label: "W/O", value: meta.workOrder, lead: true },
    { label: "CUT", value: row.cutNo },
    // Ticket-only numbering: no work order prefix, and each cut restarts at 0001.
    { label: "B", value: String(cutSequence).padStart(4, "0") },
    { label: "SIZE", value: row.inseam ? `${row.size}/${row.inseam}"` : row.size, band: true },
    // Same value the COR sheet prints under WASH; the stored bundle colour can
    // be a bare ERP code (e.g. 5000-782), so it is only the fallback.
    { label: "IL", value: meta.wash || row.color },
    { label: "Sr", value: serialRangeLabel(row), band: true },
    { label: "Q", value: String(row.bundleQty) },
    { label: "Shd", value: row.shade },
    { label: "Shk", value: row.shrinkage },
  ];
}

const fieldHeight = (field: StickerField) =>
  field.band || field.lead ? STICKER_BAND_HEIGHT : STICKER_ROW_HEIGHT;

function drawSticker(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  width: number,
  fields: StickerField[],
) {
  const valueWidth = width - STICKER_LABEL_WIDTH;
  let rowY = y;
  fields.forEach((field) => {
    const height = fieldHeight(field);
    const fontSize = field.band || field.lead ? 6.5 : 5.5;
    if (field.band) doc.rect(x, rowY, width, height).fill(BLACK);
    doc.lineWidth(0.4).strokeColor(BLACK);
    doc.rect(x, rowY, STICKER_LABEL_WIDTH, height).stroke();
    doc.rect(x + STICKER_LABEL_WIDTH, rowY, valueWidth, height).stroke();

    doc.fillColor(field.band ? "#ffffff" : BLACK).fontSize(fontSize);
    const textY = rowY + (height - fontSize * 1.15) / 2;
    const options: PDFKit.Mixins.TextOptions = { lineBreak: false, ellipsis: true };
    boldText(doc, field.label, x + 1, textY, { ...options, width: STICKER_LABEL_WIDTH - 2, align: "center" });
    boldText(doc, field.value || "—", x + STICKER_LABEL_WIDTH + 2, textY, { ...options, width: valueWidth - 4 });
    doc.fillColor(BLACK);
    rowY += height;
  });
}

export async function generateBundlingTicketsPdf(
  meta: CorReportMeta,
  rows: CorReportBundleRow[],
): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 24, font: FONT_PATH });
  doc.lineWidth(0.4).strokeColor(BLACK).fillColor(BLACK);
  const chunks: Buffer[] = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
  });

  const { left, top } = doc.page.margins;
  const pageWidth = doc.page.width - left - doc.page.margins.right;
  const pageBottom = doc.page.height - doc.page.margins.bottom;
  const stickerWidth = (pageWidth - STICKER_GAP * (STICKERS_PER_BUNDLE - 1)) / STICKERS_PER_BUNDLE;

  // Group tickets by cut, in entry order (12C3, 12B1, 12C3-2…) — Array.sort is stable,
  // so bundles keep their generation order inside each cut.
  const cutOrder = new Map(sortedCuts(rows).map((cutNo, index) => [cutNo, index]));
  const orderedRows = [...rows].sort((a, b) => cutOrder.get(a.cutNo)! - cutOrder.get(b.cutNo)!);
  const cutCounters = new Map<string, number>();
  let y = top;
  let currentCut: string | null = null;
  orderedRows.forEach((row) => {
    const cutSequence = (cutCounters.get(row.cutNo) ?? 0) + 1;
    cutCounters.set(row.cutNo, cutSequence);
    const fields = stickerFields(meta, row, cutSequence);
    const stickerHeight = fields.reduce((sum, field) => sum + fieldHeight(field), 0);
    // One cut per page: start a new page whenever the cut changes or the page is full.
    const cutChanged = currentCut !== null && currentCut !== row.cutNo;
    if (cutChanged || y + stickerHeight > pageBottom) {
      doc.addPage();
      y = top;
    }
    currentCut = row.cutNo;
    for (let i = 0; i < STICKERS_PER_BUNDLE; i += 1) {
      drawSticker(doc, left + i * (stickerWidth + STICKER_GAP), y, stickerWidth, fields);
    }
    y += stickerHeight + BUNDLE_GAP;
  });

  doc.end();
  return done;
}
