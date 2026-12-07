import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { formatDate, formatMoney, formatNumber, monthLabel, totalCents } from './rules.js';
import type { LineItem, LocalDate, Month } from './types.js';

export interface InvoiceData {
  number: number;
  referenceMonth: Month;
  issueDate: LocalDate;
  dueDate: LocalDate;
  items: LineItem[];
  issuer: string[];
  issuedTo: string[];
  paymentDetails: string[];
  contact: { email: string; phone: string };
}

const require = createRequire(import.meta.url);
const REGULAR = require.resolve('@fontsource/open-sans/files/open-sans-latin-400-normal.woff');
const BOLD = require.resolve('@fontsource/open-sans/files/open-sans-latin-700-normal.woff');

const INK = '#3d3b3a';
const SPACING = 1;
const LINE_PITCH = 13.5;
const DESCRIPTION_LINE_GAP = -2.35;
const PAGE_TOP = 60;
const ROW_LIMIT = 780;
const PAGE_LIMIT = 810;

// All coordinates are in points on an A4 page and were measured from the original invoice.
export function renderInvoice(data: InvoiceData): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 0 });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const style = (bold = false) => doc.font(bold ? BOLD : REGULAR).fontSize(10).fillColor(INK);
  const left = (text: string, x: number, y: number, bold = false) => {
    style(bold).text(text, x, y, { characterSpacing: SPACING, lineBreak: false });
  };
  const width = (text: string, bold: boolean) => style(bold).widthOfString(text, { characterSpacing: SPACING });
  const right = (text: string, edge: number, y: number, bold = false) =>
    left(text, edge - width(text, bold), y, bold);
  const center = (text: string, middle: number, y: number, bold = false) =>
    left(text, middle - width(text, bold) / 2, y, bold);
  const rule = (x1: number, x2: number, y: number) => {
    doc.moveTo(x1, y).lineTo(x2, y).lineWidth(0.75).strokeColor(INK).stroke();
  };

  // Draws one entry per line, wrapping long entries, and returns the bottom of the block.
  const block = (lines: string[], y: number, maxX: number): number => {
    for (const line of lines) {
      const options = { width: maxX - 76, characterSpacing: SPACING };
      style();
      const wrapped = Math.max(1, Math.round(doc.heightOfString(line, options) / doc.currentLineHeight(true)));
      doc.text(line, 76, y, { ...options, lineGap: LINE_PITCH - doc.currentLineHeight(false) });
      y += wrapped * LINE_PITCH;
    }
    return y;
  };

  rule(69.5, 314.7, 88);
  doc.font(REGULAR).fontSize(38).fillColor(INK);
  const titleSpacing = (526 - 333.4 - doc.widthOfString('INVOICE')) / 6;
  doc.text('INVOICE', 333.4, 62.2, { characterSpacing: titleSpacing, lineBreak: false });

  const header: [string, string, number, boolean][] = [
    ['INVOICE NUMBER', formatNumber(data.number), 114.3, true],
    ['REFERENCE MONTH', monthLabel(data.referenceMonth), 132.6, false],
    ['ISSUE DATE', formatDate(data.issueDate), 147.6, false],
    ['DUE DATE', formatDate(data.dueDate), 162.3, false],
  ];
  for (const [label, value, y, bold] of header) {
    left(label, 77.6, y, bold);
    right(value, 303.5, y, bold);
  }

  left('ISSUER:', 76, 201.5, true);
  let bottom = block(data.issuer, 220.1, 520);

  let y = Math.max(306.9, bottom + 18);
  left('ISSUED TO:', 76, y, true);
  bottom = block(data.issuedTo, y + 18.6, 520);

  y = Math.max(388.6, bottom + 9);
  left('PAYMENT DETAILS:', 76, y, true);
  bottom = block(data.paymentDetails, y + 21.5, 320);

  const tableTop = Math.max(540.3, bottom + 20);
  left('DESCRIPTION', 77.4, tableTop, true);
  center('UNIT PRICE', 325, tableTop, true);
  center('QTY', 416, tableTop, true);
  right('TOTAL', 520, tableTop, true);
  rule(69.5, 525, tableTop + 23);

  y = tableTop + 31.6;
  let rowsBottom = y;
  for (const item of data.items) {
    const options = { width: 160, characterSpacing: SPACING, lineGap: DESCRIPTION_LINE_GAP };
    style();
    const height = doc.heightOfString(item.description, options) - DESCRIPTION_LINE_GAP;
    if (y + height > ROW_LIMIT) {
      doc.addPage();
      y = PAGE_TOP;
    }
    style().text(item.description, 74.4, y, options);
    center(formatMoney(item.unitPriceCents), 320, y);
    center(String(item.quantity), 410, y);
    right(formatMoney(item.unitPriceCents * item.quantity), 513, y);
    rowsBottom = y + height;
    y = rowsBottom + 14.5;
  }

  let ruleY = rowsBottom + 12.7;
  if (ruleY + 22.4 > PAGE_LIMIT) {
    doc.addPage();
    ruleY = PAGE_TOP;
  }
  rule(62.5, 518, ruleY);
  const totalY = ruleY + 8.8;
  left('TOTAL', 70.4, totalY, true);
  right(formatMoney(totalCents(data.items)), 511, totalY, true);

  let contactY = Math.max(675.3, totalY + 40);
  if (contactY + 42.7 > PAGE_LIMIT) {
    doc.addPage();
    contactY = PAGE_TOP;
  }
  right('CONTACT INFORMATION', 521, contactY, true);
  right(`E-mail: ${data.contact.email}`, 521, contactY + 15.6);
  right(`Phone Number/Whatsapp: ${data.contact.phone}`, 521, contactY + 29.1);

  doc.end();
  return done;
}
