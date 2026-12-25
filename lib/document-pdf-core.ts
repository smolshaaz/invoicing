import fontkit from "@pdf-lib/fontkit";
import {
  PDFDocument,
  degrees,
  rgb,
  setCharacterSpacing,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
} from "pdf-lib";
import {
  formatDocAmount,
  formatDocQuantity,
  type CustomerDocumentModel,
  type PaginatedLineItem,
} from "./document-layout";
import { buildQrMatrix, type QrMatrix } from "./compliance/qr-image";
import { demoWatermarkText, isDemoMode } from "./demo-mode";

const PX = 0.75;
const MM = 72 / 25.4;
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const TOP = PAGE_H - 13.5 * MM;
const BOTTOM = 12 * MM;
const LEFT = 16 * MM;
const RIGHT = PAGE_W - 16 * MM;
const WIDTH = RIGHT - LEFT;
const FOOTER_RULE_Y = BOTTOM + 8.2 * 1.2 + 8 * PX;
const CONTENT_FLOOR = FOOTER_RULE_Y + 8;

const HEAD_GAP = 22 * PX;
const HEAD_UNIT = (WIDTH - 2 * HEAD_GAP) / 2.92;
const CUSTOMER_W = 1.02 * HEAD_UNIT;
const META_X = LEFT + CUSTOMER_W + HEAD_GAP;

const CELL_PAD = 6 * PX;
const DESC_X = LEFT + WIDTH * 0.05 + CELL_PAD;
const DESC_W = WIDTH * 0.65 - 2 * CELL_PAD;
const QTY_RIGHT = LEFT + WIDTH * 0.82 - CELL_PAD;

const CLOSING_GAP = 44 * PX;
const COPY_W = (WIDTH - CLOSING_GAP) * (1.18 / 2);
const TOTALS_X = LEFT + COPY_W + CLOSING_GAP;

function hex(value: string): RGB {
  const n = Number.parseInt(value.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

const C = {
  display: hex("#101e38"),
  ink: hex("#142139"),
  arTitle: hex("#16243e"),
  body: hex("#3d4b63"),
  muted: hex("#596577"),
  soft: hex("#6e7a8c"),
  gtLabel: hex("#263550"),
  totalsLabel: hex("#39475d"),
  totalsValue: hex("#1a2740"),
  line: hex("#d8dde4"),
  headRule: hex("#c5cdd8"),
  totalsRule: hex("#cbd2da"),
  footRule: hex("#cfd6df"),
  refBg: hex("#f4f6f8"),
  refBar: hex("#536984"),
};

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

export interface PdfFontBytes {
  regular: Uint8Array;
  medium: Uint8Array;
  semiBold: Uint8Array;
  bold: Uint8Array;
  ar: Uint8Array;
  arSemi: Uint8Array;
}

interface Fonts {
  regular: PDFFont;
  medium: PDFFont;
  semiBold: PDFFont;
  bold: PDFFont;
  ar: PDFFont;
  arSemi: PDFFont;
}

const GHOST = {
  drawText() {},
  drawLine() {},
  drawRectangle() {},
  drawImage() {},
  pushOperators() {},
} as unknown as PDFPage;

function pick(value: string, latin: PDFFont, arabic: PDFFont) {
  return ARABIC.test(value) ? arabic : latin;
}

function baseline(top: number, size: number, lineHeight: number) {
  return top - ((lineHeight - 1) * size) / 2 - 0.8 * size;
}

function textWidth(value: string, font: PDFFont, size: number, tracking = 0) {
  return font.widthOfTextAtSize(value, size) + tracking * [...value].length;
}

function text(
  page: PDFPage,
  value: string,
  x: number,
  y: number,
  font: PDFFont,
  size: number,
  color: RGB,
  align: "left" | "right" | "center" = "left",
  tracking = 0,
) {
  if (!value) return 0;
  const w = textWidth(value, font, size, tracking);
  const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
  if (tracking) page.pushOperators(setCharacterSpacing(tracking));
  page.drawText(value, { x: left, y, font, size, color });
  if (tracking) page.pushOperators(setCharacterSpacing(0));
  return w;
}

function rule(
  page: PDFPage,
  y: number,
  x1: number,
  x2: number,
  color: RGB,
  thickness: number,
) {
  page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color });
}

function wrap(value: string, font: PDFFont, size: number, maxWidth: number) {
  const lines: string[] = [];
  for (const paragraph of value.split(/\r?\n/)) {
    const words = paragraph
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .filter(Boolean);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (!current || font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function bilingualLabel(
  page: PDFPage,
  english: string,
  arabic: string,
  x: number,
  y: number,
  latin: PDFFont,
  arabicFont: PDFFont,
  size: number,
  color: RGB,
  arabicColor = color,
) {
  const w = text(page, `${english} / `, x, y, latin, size, color);
  text(page, arabic, x + w, y, arabicFont, size, arabicColor);
}

function drawFirstHeader(page: PDFPage, model: CustomerDocumentModel, f: Fonts) {
  const titleSize = model.heading.english.length > 14 ? 22 : 31;
  let y = TOP;
  for (const line of wrap(model.heading.english, f.bold, titleSize, 250)) {
    text(
      page,
      line,
      LEFT - 0.04 * titleSize,
      baseline(y, titleSize, 0.96),
      f.bold,
      titleSize,
      C.display,
      "left",
      -0.05 * titleSize,
    );
    y -= 0.96 * titleSize;
  }
  const arSize = titleSize === 31 ? 16.5 : 13;
  y -= 7 * PX;
  text(
    page,
    model.heading.arabic,
    LEFT,
    baseline(y, arSize, 1.15),
    f.arSemi,
    arSize,
    C.arTitle,
  );
  const titleBottom = y - 1.15 * arSize;

  let r = TOP;
  if (model.hasSeller) {
    const name = model.seller.name?.trim();
    if (name) {
      const font = pick(name, f.bold, f.arSemi);
      for (const line of wrap(name, font, 10.2, 300)) {
        text(
          page,
          line,
          RIGHT,
          baseline(r, 10.2, 1.26),
          font,
          10.2,
          C.display,
          "right",
        );
        r -= 10.2 * 1.26;
      }
    }
    const nameAr = model.seller.nameAr?.trim();
    if (nameAr) {
      r -= 2 * PX;
      text(page, nameAr, RIGHT, baseline(r, 10, 1.28), f.arSemi, 10, C.body, "right");
      r -= 10 * 1.28 + 5 * PX;
    }
    for (const detail of model.sellerLines) {
      const font = pick(detail, f.regular, f.ar);
      for (const line of wrap(detail, font, 9, 260)) {
        text(page, line, RIGHT, baseline(r, 9, 1.4), font, 9, C.muted, "right");
        r -= 9 * 1.4 + 1.5 * PX;
      }
    }
  }

  const rowTop = Math.min(titleBottom, r) - 19 * PX;

  let c = rowTop;
  bilingualLabel(
    page,
    model.customerLabel,
    model.customerLabelAr,
    LEFT,
    baseline(c, 8.8, 1.3),
    f.semiBold,
    f.arSemi,
    8.8,
    C.muted,
  );
  c -= 8.8 * 1.3 + 5 * PX;
  const customerName = model.customer?.name?.trim() || "Customer not selected";
  const nameFont = pick(customerName, f.bold, f.arSemi);
  for (const line of wrap(customerName, nameFont, 12.5, CUSTOMER_W)) {
    text(
      page,
      line,
      LEFT,
      baseline(c, 12.5, 1.22),
      nameFont,
      12.5,
      model.customer?.name?.trim() ? C.ink : C.soft,
    );
    c -= 12.5 * 1.22;
  }
  const customerAr = model.customer?.nameAr?.trim();
  if (customerAr) {
    text(page, customerAr, LEFT, baseline(c, 10.5, 1.25), f.ar, 10.5, C.body);
    c -= 10.5 * 1.25;
  }
  c -= 4 * PX;
  for (const detail of model.customerLines) {
    const font = pick(detail, f.regular, f.ar);
    for (const line of wrap(detail, font, 9, CUSTOMER_W)) {
      text(page, line, LEFT, baseline(c, 9, 1.4), font, 9, C.muted);
      c -= 9 * 1.4 + 1.5 * PX;
    }
  }

  let m = rowTop;
  model.metadata.forEach((row, index) => {
    if (index > 0) m -= 8 * PX;
    text(page, row.label, META_X, baseline(m, 8.5, 1.24), f.medium, 8.5, C.muted);
    m -= 8.5 * 1.24 + 1 * PX;
    text(page, row.labelAr, META_X, baseline(m, 8.2, 1.24), f.ar, 8.2, C.soft);
    m -= 8.2 * 1.24 + 1.5 * PX;
    text(page, row.value, META_X, baseline(m, 9.8, 1.25), f.bold, 9.8, C.ink);
    m -= 9.8 * 1.25;
  });

  const rowBottom = Math.min(c, m);

  const amount = formatDocAmount(model.totals.total);
  const amountBaseline = rowBottom + 0.22 * 25.5;
  const amountWidth = text(
    page,
    amount,
    RIGHT,
    amountBaseline,
    f.bold,
    25.5,
    C.display,
    "right",
    -0.035 * 25.5,
  );
  text(
    page,
    "SAR",
    RIGHT - amountWidth - 4 * PX,
    amountBaseline,
    f.semiBold,
    11,
    C.muted,
    "right",
  );
  const arTop = rowBottom + 25.5 + 5 * PX + 8.8 * 1.3;
  text(
    page,
    "المبلغ الإجمالي",
    RIGHT,
    baseline(arTop, 8.8, 1.3),
    f.arSemi,
    8.8,
    C.muted,
    "right",
  );
  const labelTop = arTop + 1 * PX + 9 * 1.3;
  text(
    page,
    "Total amount",
    RIGHT,
    baseline(labelTop, 9, 1.3),
    f.semiBold,
    9,
    C.gtLabel,
    "right",
  );

  return rowBottom;
}

function drawCorrection(
  page: PDFPage,
  model: CustomerDocumentModel,
  f: Fonts,
  top: number,
) {
  const notice = model.correctionNotice;
  if (!notice) return top;
  const height = notice.reason ? 34 : 22;
  page.drawRectangle({ x: LEFT, y: top - height, width: WIDTH, height, color: C.refBg });
  page.drawRectangle({ x: LEFT, y: top - height, width: 2.25, height, color: C.refBar });
  text(
    page,
    `Reference invoice: ${notice.originalInvoiceNumber}`,
    LEFT + 9,
    top - 14,
    f.semiBold,
    8.6,
    C.ink,
  );
  if (notice.reason)
    text(page, notice.reason, LEFT + 9, top - 26, f.regular, 8.4, C.muted);
  return top - height;
}

function drawContinuationHeader(
  page: PDFPage,
  model: CustomerDocumentModel,
  f: Fonts,
) {
  const y = baseline(TOP, 11, 1.46);
  text(
    page,
    `${model.heading.english} · ${model.numberLabel}`,
    LEFT,
    y,
    f.bold,
    11,
    C.display,
    "left",
    -0.02 * 11,
  );
  const meta = [
    model.customer?.name?.trim(),
    model.issueDateDisplay !== "Not set" ? model.issueDateDisplay : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  if (meta)
    text(page, meta, RIGHT, y, pick(meta, f.regular, f.ar), 9, C.muted, "right");
  return TOP - 11 * 1.46 - 12 * PX - 6 * PX;
}

function drawTableHeader(page: PDFPage, f: Fonts, top: number) {
  const enTop = top - 7 * PX;
  const en = baseline(enTop, 8.6, 1.26);
  const arTop = enTop - 8.6 * 1.26 - 2 * PX;
  const ar = baseline(arTop, 8.2, 1.26);
  text(page, "#", LEFT, ar, f.bold, 8.6, C.ink);
  text(page, "Description", DESC_X, en, f.bold, 8.6, C.ink);
  text(page, "الوصف", DESC_X, ar, f.ar, 8.2, C.muted);
  text(page, "Qty", QTY_RIGHT, en, f.bold, 8.6, C.ink, "right");
  text(page, "الكمية", QTY_RIGHT, ar, f.ar, 8.2, C.muted, "right");
  text(page, "Amount (excl. VAT)", RIGHT, en, f.bold, 8.6, C.ink, "right");
  text(page, "المبلغ قبل الضريبة", RIGHT, ar, f.ar, 8.2, C.muted, "right");
  const bottom = arTop - 8.2 * 1.26 - 8 * PX;
  rule(page, bottom, LEFT, RIGHT, C.headRule, 1.2 * PX);
  return bottom;
}

function drawRow(
  page: PDFPage,
  item: PaginatedLineItem,
  model: CustomerDocumentModel,
  f: Fonts,
  top: number,
) {
  const cellTop = top - 10 * PX;
  const first = baseline(cellTop, 10, 1.3);

  let t = cellTop;
  const titleFont = pick(item.title, f.semiBold, f.arSemi);
  for (const line of wrap(item.title, titleFont, 10, DESC_W)) {
    text(page, line, DESC_X, baseline(t, 10, 1.3), titleFont, 10, C.ink);
    t -= 13;
  }
  if (item.detail) {
    t -= 2.5 * PX;
    const detailFont = pick(item.detail, f.regular, f.ar);
    for (const line of wrap(item.detail, detailFont, 9.35, DESC_W)) {
      text(page, line, DESC_X, baseline(t, 9.35, 1.43), detailFont, 9.35, C.body);
      t -= 9.35 * 1.43;
    }
  }

  text(page, String(item.index), LEFT, first, f.medium, 9.5, C.muted);

  const unit = (item.line.unitCode || "PCE").toUpperCase();
  const unitWidth = text(
    page,
    unit,
    QTY_RIGHT,
    first,
    f.medium,
    8.4,
    C.muted,
    "right",
  );
  text(
    page,
    formatDocQuantity(item.line.quantity),
    QTY_RIGHT - unitWidth - 3 * PX,
    first,
    f.medium,
    9.6,
    C.ink,
    "right",
  );

  text(
    page,
    formatDocAmount(item.amounts.gross),
    RIGHT,
    first,
    f.semiBold,
    10,
    C.ink,
    "right",
  );
  let r = cellTop - 13;
  const notes: string[] = [];
  if (item.line.discount > 0)
    notes.push(`Disc. -${formatDocAmount(item.line.discount)}`);
  if (model.taxEnabled && model.uniformVatRate === null)
    notes.push(`VAT ${item.line.vatRate}%`);
  for (const note of notes) {
    text(page, note, RIGHT, baseline(r, 8, 1.4), f.regular, 8, C.soft, "right");
    r -= 8 * 1.4;
  }

  const bottom = Math.min(t, r) - 10 * PX;
  rule(page, bottom, LEFT, RIGHT, C.line, 0.75);
  return bottom;
}

function drawEmptyRow(page: PDFPage, f: Fonts, top: number) {
  text(
    page,
    "No items added.",
    LEFT + WIDTH / 2,
    top - 28,
    f.regular,
    9.4,
    C.soft,
    "center",
  );
  rule(page, top - 48, LEFT, RIGHT, C.line, 0.75);
  return top - 48;
}

type PdfQrDrawable =
  | { kind: "image"; image: PDFImage }
  | { kind: "matrix"; matrix: QrMatrix };

const QR_SIZE = 78;

function drawQrCode(page: PDFPage, qr: PdfQrDrawable, x: number, top: number) {
  if (qr.kind === "image") {
    page.drawImage(qr.image, { x, y: top - QR_SIZE, width: QR_SIZE, height: QR_SIZE });
    return;
  }
  const margin = 2;
  const total = qr.matrix.size + margin * 2;
  const cell = QR_SIZE / total;
  page.drawRectangle({
    x,
    y: top - QR_SIZE,
    width: QR_SIZE,
    height: QR_SIZE,
    color: rgb(1, 1, 1),
  });
  const black = rgb(0, 0, 0);
  for (let row = 0; row < qr.matrix.size; row++) {
    let runStart = -1;
    for (let col = 0; col <= qr.matrix.size; col++) {
      const dark = col < qr.matrix.size && qr.matrix.isDark(row, col);
      if (dark && runStart === -1) {
        runStart = col;
      } else if (!dark && runStart !== -1) {
        const len = col - runStart;
        page.drawRectangle({
          x: x + (runStart + margin) * cell,
          y: top - (row + margin + 1) * cell,
          width: len * cell,
          height: cell,
          color: black,
        });
        runStart = -1;
      }
    }
  }
}

function drawClosing(
  page: PDFPage,
  model: CustomerDocumentModel,
  f: Fonts,
  qr: PdfQrDrawable | null,
  top: number,
) {
  let copyX = LEFT;
  let copyW = COPY_W;
  let leftBottom = top;
  if (qr) {
    drawQrCode(page, qr, LEFT, top);
    copyX += QR_SIZE + 14;
    copyW -= QR_SIZE + 14;
    leftBottom = top - QR_SIZE;
  }
  let l = top;
  model.copyBlocks.forEach((block, index) => {
    if (index > 0) l -= 18 * PX;
    bilingualLabel(
      page,
      block.label,
      block.labelAr,
      copyX,
      baseline(l, 9.8, 1.3),
      f.bold,
      f.arSemi,
      9.8,
      C.ink,
      C.body,
    );
    l -= 9.8 * 1.3 + 6 * PX;
    block.items.forEach((item, itemIndex) => {
      if (itemIndex > 0) l -= 6 * PX;
      text(page, "–", copyX, baseline(l, 9, 1.5), f.regular, 9, C.soft);
      const font = pick(item, f.regular, f.ar);
      for (const line of wrap(item, font, 9, copyW - 12 * PX)) {
        text(page, line, copyX + 12 * PX, baseline(l, 9, 1.5), font, 9, C.muted);
        l -= 9 * 1.5;
      }
    });
  });
  leftBottom = Math.min(leftBottom, l);

  const rows: Array<{ en: string; ar: string; value: string; plain?: boolean }> =
    [
      {
        en: "Subtotal (excl. VAT)",
        ar: "المجموع الفرعي دون الضريبة",
        value: formatDocAmount(model.totals.subtotal),
      },
      {
        en: "Discount",
        ar: "الخصم",
        value:
          model.totals.discount > 0
            ? `-${formatDocAmount(model.totals.discount)}`
            : formatDocAmount(0),
      },
      ...(model.totals.discount > 0
        ? [
            {
              en: "Taxable amount (excl. VAT)",
              ar: "المبلغ الخاضع للضريبة",
              value: formatDocAmount(model.totals.taxable),
            },
          ]
        : []),
      model.taxEnabled
        ? {
            en:
              model.uniformVatRate !== null
                ? `Total VAT (${model.uniformVatRate}%)`
                : "Total VAT",
            ar: "إجمالي ضريبة القيمة المضافة",
            value: formatDocAmount(model.totals.vat),
          }
        : {
            en: "VAT",
            ar: "ضريبة القيمة المضافة",
            value: "Not added",
            plain: true,
          },
    ];

  let y = top;
  for (const row of rows) {
    const enTop = y - 9 * PX;
    text(
      page,
      row.en,
      TOTALS_X,
      baseline(enTop, 9.4, 1.32),
      f.medium,
      9.4,
      C.totalsLabel,
    );
    const arTop = enTop - 9.4 * 1.32 - 2 * PX;
    const arBase = baseline(arTop, 8.6, 1.32);
    text(page, row.ar, TOTALS_X, arBase, f.ar, 8.6, C.muted);
    if (row.plain) {
      text(page, row.value, RIGHT, arBase, f.semiBold, 9.4, C.muted, "right");
    } else {
      const w = text(
        page,
        row.value,
        RIGHT,
        arBase,
        f.semiBold,
        10,
        C.totalsValue,
        "right",
      );
      text(
        page,
        "SAR",
        RIGHT - w - 4 * PX,
        arBase,
        f.semiBold,
        8.2,
        C.muted,
        "right",
      );
    }
    y = arTop - 8.6 * 1.32 - 9 * PX;
    rule(page, y, TOTALS_X, RIGHT, C.totalsRule, 0.75);
  }
  const finalTop = y - 13 * PX;
  text(
    page,
    "Total amount",
    TOTALS_X,
    baseline(finalTop, 11, 1.32),
    f.bold,
    11,
    C.display,
  );
  const finalArTop = finalTop - 11 * 1.32 - 2 * PX;
  const finalBase = baseline(finalArTop, 9.6, 1.32);
  text(page, "المبلغ الإجمالي", TOTALS_X, finalBase, f.arSemi, 9.6, C.ink);
  const w = text(
    page,
    formatDocAmount(model.totals.total),
    RIGHT,
    finalBase,
    f.bold,
    13.5,
    C.display,
    "right",
  );
  text(page, "SAR", RIGHT - w - 4 * PX, finalBase, f.bold, 9.2, C.ink, "right");
  const totalsBottom = finalArTop - 9.6 * 1.32 - 9 * PX;

  return Math.min(leftBottom, totalsBottom);
}

function drawDemoWatermark(page: PDFPage, f: Fonts) {
  if (!isDemoMode()) return;
  const label = demoWatermarkText();
  const stampColor = rgb(0.72, 0.11, 0.11);

  const positions = [
    { x: 60, y: 150 },
    { x: 320, y: 240 },
    { x: 55, y: 420 },
    { x: 315, y: 520 },
    { x: 70, y: 690 },
  ];
  for (const pos of positions) {
    page.drawText("DEMO", {
      x: pos.x,
      y: pos.y + 18,
      font: f.bold,
      size: 36,
      color: stampColor,
      opacity: 0.085,
      rotate: degrees(34),
    });
    page.drawText(label, {
      x: pos.x - 10,
      y: pos.y,
      font: f.semiBold,
      size: 10,
      color: stampColor,
      opacity: 0.12,
      rotate: degrees(34),
    });
  }

  page.drawText("DEMO COPY", {
    x: 118,
    y: 350,
    font: f.bold,
    size: 64,
    color: stampColor,
    opacity: 0.11,
    rotate: degrees(34),
  });
  page.drawText("TESTING SANDBOX · NOT A LEGAL TAX INVOICE", {
    x: 120,
    y: 316,
    font: f.semiBold,
    size: 13.5,
    color: stampColor,
    opacity: 0.16,
    rotate: degrees(34),
  });
}

function drawFooter(
  page: PDFPage,
  model: CustomerDocumentModel,
  f: Fonts,
  pageNumber: number,
  totalPages: number,
) {
  rule(page, FOOTER_RULE_Y, LEFT, RIGHT, C.footRule, 0.75);
  const y = BOTTOM + 2.5;
  const seller = model.seller.name?.trim() ?? "";
  text(page, seller, LEFT, y, pick(seller, f.regular, f.ar), 8.2, C.muted);
  text(
    page,
    `${model.footerKindLabel} · ${model.numberLabel}`,
    LEFT + WIDTH / 2,
    y,
    f.regular,
    8.2,
    C.muted,
    "center",
  );
  text(
    page,
    `Page ${pageNumber} of ${totalPages}`,
    RIGHT,
    y,
    f.regular,
    8.2,
    C.muted,
    "right",
  );
}

function firstBodyTop(page: PDFPage, model: CustomerDocumentModel, f: Fonts) {
  let y = drawFirstHeader(page, model, f);
  if (model.correctionNotice) y = drawCorrection(page, model, f, y - 14 * PX);
  return y - 20 * PX;
}

function continuationBodyTop(
  page: PDFPage,
  model: CustomerDocumentModel,
  f: Fonts,
) {
  return drawContinuationHeader(page, model, f) - 4 * PX;
}

function planPages(
  model: CustomerDocumentModel,
  f: Fonts,
  qr: PdfQrDrawable | null,
) {
  const items = model.pages.flatMap((slice) => slice.items);
  const headerH = (top: number) => top - drawTableHeader(GHOST, f, top);
  const firstStart = firstBodyTop(GHOST, model, f);
  const contStart = continuationBodyTop(GHOST, model, f);
  const rowH = (item: PaginatedLineItem) => -drawRow(GHOST, item, model, f, 0);
  const closingH = 30 * PX - drawClosing(GHOST, model, f, qr, 0);

  const pages: PaginatedLineItem[][] = [[]];
  let cursor = firstStart - headerH(firstStart) - (items.length ? 0 : 48);
  for (const item of items) {
    const h = rowH(item);
    const current = pages[pages.length - 1];
    if (current.length > 0 && cursor - h < CONTENT_FLOOR) {
      pages.push([item]);
      cursor = contStart - headerH(contStart) - h;
    } else {
      current.push(item);
      cursor -= h;
    }
  }
  if (cursor - closingH < CONTENT_FLOOR) {
    const last = pages[pages.length - 1];
    pages.push(last.length >= 2 ? [last.pop()!] : []);
  }
  return { items, pages };
}

function decodeBase64DataUrl(dataUrl: string): Uint8Array {
  const base64 = dataUrl.replace(/^data:image\/(png|jpeg);base64,/, "");
  if (typeof Buffer !== "undefined") {
    return Buffer.from(base64, "base64");
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function renderDocumentPdfWithFonts(
  model: CustomerDocumentModel,
  bytes: PdfFontBytes,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`${model.footerKindLabel} ${model.numberLabel}`);
  if (model.seller.name) pdf.setAuthor(model.seller.name);

  const f: Fonts = {
    regular: await pdf.embedFont(bytes.regular, { subset: true }),
    medium: await pdf.embedFont(bytes.medium, { subset: true }),
    semiBold: await pdf.embedFont(bytes.semiBold, { subset: true }),
    bold: await pdf.embedFont(bytes.bold, { subset: true }),
    ar: await pdf.embedFont(bytes.ar, { subset: true }),
    arSemi: await pdf.embedFont(bytes.arSemi, { subset: true }),
  };

  let qr: PdfQrDrawable | null = null;
  if (model.qrPayload) {
    try {
      qr = { kind: "matrix", matrix: buildQrMatrix(model.qrPayload) };
    } catch {
      qr = null;
    }
  } else if (
    model.qrImageSource &&
    !model.qrImageSource.startsWith("data:image/svg+xml")
  ) {
    try {
      const data = decodeBase64DataUrl(model.qrImageSource);
      const image = model.qrImageSource.includes("image/jpeg")
        ? await pdf.embedJpg(data)
        : await pdf.embedPng(data);
      qr = { kind: "image", image };
    } catch {
      qr = null;
    }
  }

  const { items, pages } = planPages(model, f, qr);
  pages.forEach((rows, index) => {
    const page = pdf.addPage([PAGE_W, PAGE_H]);
    let y =
      index === 0
        ? firstBodyTop(page, model, f)
        : continuationBodyTop(page, model, f);
    if (rows.length > 0 || index === 0) {
      y = drawTableHeader(page, f, y);
      if (items.length === 0) y = drawEmptyRow(page, f, y);
      for (const row of rows) y = drawRow(page, row, model, f, y);
    }
    if (index === pages.length - 1)
      drawClosing(page, model, f, qr, y - 30 * PX);
    drawFooter(page, model, f, index + 1, pages.length);
    drawDemoWatermark(page, f);
  });

  return pdf.save();
}
