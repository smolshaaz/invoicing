import { documentTotals, lineTotals } from "./calculations";
import { qrPayloadToSvgDataUrl } from "./compliance/qr-image";
import { shortDate } from "./format";
import type { CustomerRecord } from "./product-types";
import type {
  DocumentKind,
  FiscalDocumentType,
  LineItem,
  Party,
} from "./types";

export type DocumentVariant = "invoice" | "quotation";

export interface DocumentHeading {
  english: string;
  arabic: string;
}

export interface DocumentMetadataRow {
  label: string;
  labelAr: string;
  value: string;
}

export interface DocumentCopyBlock {
  label: string;
  labelAr: string;
  items: string[];
}

export interface PaginatedLineItem {
  index: number;
  line: LineItem;
  title: string;
  detail?: string;
  amounts: {
    gross: number;
    taxable: number;
    vat: number;
    total: number;
  };
}

export interface DocumentPageSlice {
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  items: PaginatedLineItem[];
  showClosing: boolean;
}

export interface CustomerDocumentModel {
  variant: DocumentVariant;
  heading: DocumentHeading;
  footerKindLabel: string;
  numberLabel: string;
  issueDateDisplay: string;
  seller: Party;
  hasSeller: boolean;
  sellerLines: string[];
  customer?: CustomerRecord | Party;
  customerLabel: string;
  customerLabelAr: string;
  customerLines: string[];
  metadata: DocumentMetadataRow[];
  taxEnabled: boolean;
  uniformVatRate: number | null;
  totals: {
    subtotal: number;
    discount: number;
    taxable: number;
    vat: number;
    total: number;
  };
  copyBlocks: DocumentCopyBlock[];
  correctionNotice?: {
    originalInvoiceNumber: string;
    reason?: string;
  };
  qrImageSource?: string;
  qrPayload?: string;
  pages: DocumentPageSlice[];
}

const invoiceHeadings: Record<
  FiscalDocumentType,
  Record<DocumentKind, DocumentHeading>
> = {
  INVOICE: {
    STANDARD: {
      english: "TAX INVOICE",
      arabic: "فاتورة ضريبية",
    },
    SIMPLIFIED: {
      english: "SIMPLIFIED TAX INVOICE",
      arabic: "فاتورة ضريبية مبسطة",
    },
  },
  CREDIT_NOTE: {
    STANDARD: {
      english: "TAX CREDIT NOTE",
      arabic: "إشعار دائن ضريبي",
    },
    SIMPLIFIED: {
      english: "SIMPLIFIED TAX CREDIT NOTE",
      arabic: "إشعار دائن لفاتورة ضريبية مبسطة",
    },
  },
  DEBIT_NOTE: {
    STANDARD: {
      english: "TAX DEBIT NOTE",
      arabic: "إشعار مدين ضريبي",
    },
    SIMPLIFIED: {
      english: "SIMPLIFIED TAX DEBIT NOTE",
      arabic: "إشعار مدين لفاتورة ضريبية مبسطة",
    },
  },
};

const documentNumberLabels: Record<
  FiscalDocumentType,
  { english: string; arabic: string }
> = {
  INVOICE: { english: "Invoice number", arabic: "رقم الفاتورة" },
  CREDIT_NOTE: {
    english: "Credit note number",
    arabic: "رقم الإشعار الدائن",
  },
  DEBIT_NOTE: { english: "Debit note number", arabic: "رقم الإشعار المدين" },
};

const amountFormatter = new Intl.NumberFormat("en-SA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const quantityFormatter = new Intl.NumberFormat("en-SA", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatDocAmount(value: number) {
  return amountFormatter.format(value);
}

export function formatDocQuantity(value: number) {
  return quantityFormatter.format(value);
}

export function formatDocDate(value?: string) {
  if (!value) return "Not set";
  try {
    return shortDate(value);
  } catch {
    return value;
  }
}

export function resolveQrImageSource(value?: string) {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("data:image/")) return trimmed;
  if (trimmed.startsWith("iVBORw0KGgo"))
    return `data:image/png;base64,${trimmed}`;
  if (trimmed.startsWith("/9j/")) return `data:image/jpeg;base64,${trimmed}`;
  // ZATCA Base64 TLV string -> generate a scannable vector QR SVG synchronously.
  try {
    return qrPayloadToSvgDataUrl(trimmed);
  } catch {
    return undefined;
  }
}

export function isRawQrPayload(value?: string): value is string {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  if (
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("iVBORw0KGgo") ||
    trimmed.startsWith("/9j/")
  ) {
    return false;
  }
  return true;
}

export function splitItemDescription(raw: string): {
  title: string;
  detail?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { title: "Item description not entered" };
  }

  const newlineIdx = trimmed.indexOf("\n");
  if (newlineIdx > 0) {
    const first = trimmed.slice(0, newlineIdx).trim();
    const rest = trimmed.slice(newlineIdx + 1).trim();
    return rest ? { title: first, detail: rest } : { title: first };
  }

  return { title: trimmed };
}

export function splitEditableItemDescription(raw: string): {
  title: string;
  detail: string;
} {
  const newlineIdx = raw.indexOf("\n");
  if (newlineIdx === -1) {
    return { title: raw, detail: "" };
  }
  return {
    title: raw.slice(0, newlineIdx),
    detail: raw.slice(newlineIdx + 1),
  };
}

export function joinEditableItemDescription(
  title: string,
  detail: string,
): string {
  const cleanTitle = title.replace(/\r?\n/g, " ");
  return detail.length > 0 ? `${cleanTitle}\n${detail}` : cleanTitle;
}

export function parseCopyItems(value?: string): string[] {
  if (!value) return [];
  return value
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-–—•*]\s+/, "").trim())
    .filter(Boolean);
}

export function hasPartyIdentity(party?: Party | CustomerRecord): boolean {
  if (!party) return false;
  const addr = party.address;
  const hasAddress = Boolean(
    addr &&
      (addr.buildingNumber?.trim() ||
        addr.street?.trim() ||
        addr.district?.trim() ||
        addr.city?.trim() ||
        addr.postalCode?.trim()),
  );
  return Boolean(
    party.name?.trim() ||
      party.nameAr?.trim() ||
      party.vatNumber?.trim() ||
      party.additionalId?.trim() ||
      party.email?.trim() ||
      ("phone" in party && party.phone?.trim()) ||
      hasAddress,
  );
}

export function formatPartyLines(
  party?: Party | CustomerRecord,
  includeAdditionalId = true,
): string[] {
  if (!party || !hasPartyIdentity(party)) return [];

  const lines: string[] = [];
  const address = party.address;
  if (address) {
    const street = address.street?.trim() || "";
    const district = address.district?.trim() || "";
    const building = address.buildingNumber?.trim() || "";
    const city = address.city?.trim() || "";
    const postal = address.postalCode?.trim() || "";

    const sameStreetAndDistrict =
      street &&
      district &&
      street.toLocaleLowerCase() === district.toLocaleLowerCase();

    const line1Parts = [
      [building, street].filter(Boolean).join(" "),
      !sameStreetAndDistrict ? district : "",
    ].filter(Boolean);

    if (line1Parts.length) {
      lines.push(line1Parts.join(", "));
    }

    const cityPostal = [city, postal].filter(Boolean).join(" ");
    const hasRealLocation = Boolean(line1Parts.length || cityPostal);
    const country =
      hasRealLocation && address.countryCode === "SA"
        ? "Saudi Arabia"
        : hasRealLocation
          ? address.countryCode
          : "";
    const line2 = [cityPostal, country].filter(Boolean).join(", ");
    if (line2) {
      lines.push(line2);
    }
  }

  const ids: string[] = [];
  if (party.vatNumber?.trim()) {
    ids.push(`VAT ${party.vatNumber.trim()}`);
  }
  if (includeAdditionalId && party.additionalId?.trim()) {
    const prefix =
      party.additionalIdType === "CRN"
        ? "CR"
        : party.additionalIdType || "ID";
    ids.push(`${prefix} ${party.additionalId.trim()}`);
  }
  if (ids.length) {
    lines.push(ids.join(" · "));
  }

  if ("phone" in party && party.phone?.trim()) {
    lines.push(party.phone.trim());
  }
  if (party.email?.trim()) {
    lines.push(party.email.trim());
  }

  return lines;
}

function estimateWrappedLineCount(text: string, maxUnits: number): number {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return 0;

  const tokenUnits = (word: string) => {
    let units = 0;
    for (const ch of word) {
      if ("ilI1.,:;'!|()[]-–/".includes(ch)) units += 0.52;
      else if ("MW@#%&QGO0Dmw".includes(ch)) units += 1.3;
      else if (ch >= "A" && ch <= "Z") units += 1.1;
      else units += 0.94;
    }
    return units;
  };

  let lines = 1;
  let lineUnits = 0;
  for (const word of cleaned.split(" ")) {
    const wUnits = tokenUnits(word);
    const next = lineUnits === 0 ? wUnits : lineUnits + 0.5 + wUnits;
    if (lineUnits > 0 && next > maxUnits) {
      lines += 1;
      lineUnits = wUnits;
    } else {
      lineUnits = next;
    }
  }
  return lines;
}

// Mirrors lib/document-pdf.ts: rows start below the header, content stops
// above the footer rule (all distances in pt from the top of an A4 page).
function estimateRowPoints(item: PaginatedLineItem): number {
  const titleLines = Math.max(1, estimateWrappedLineCount(item.title, 58));
  const detailLines = item.detail
    ? item.detail
        .split(/\r?\n/)
        .reduce(
          (count, paragraph) =>
            count + Math.max(1, estimateWrappedLineCount(paragraph, 62)),
          0,
        )
    : 0;
  const textHeight =
    titleLines * 13 + (detailLines > 0 ? 1.9 + detailLines * 13.37 : 0);
  const noteHeight = 13 + (item.line.discount > 0 ? 11.2 : 0);
  return 15.75 + Math.max(textHeight, noteHeight);
}

function estimateClosingPoints(
  copyBlocks: DocumentCopyBlock[],
  hasDiscount: boolean,
  hasQr: boolean,
): number {
  let copyPts = 0;
  copyBlocks.forEach((block, idx) => {
    if (idx > 0) copyPts += 13.5;
    copyPts += 17.25;
    block.items.forEach((bullet, bulletIdx) => {
      if (bulletIdx > 0) copyPts += 4.5;
      copyPts += Math.max(1, estimateWrappedLineCount(bullet, 50)) * 13.5;
    });
  });
  if (hasQr) copyPts = Math.max(copyPts, 72);
  const totalsPts = (hasDiscount ? 4 : 3) * 38.75 + 43.7;
  return 22.5 + Math.max(copyPts, totalsPts);
}

function paginateDocument(
  items: PaginatedLineItem[],
  copyBlocks: DocumentCopyBlock[],
  options: {
    metadataCount: number;
    sellerLineCount: number;
    customerLineCount: number;
    hasCorrection: boolean;
    hasDiscount: boolean;
    hasQr: boolean;
  },
): DocumentPageSlice[] {
  const FLOOR = 784;
  const row1 = Math.max(54, 31 + options.sellerLineCount * 13.7);
  const row2 = Math.max(
    53,
    34 + options.customerLineCount * 13.7,
    options.metadataCount * 34.5 - 6,
  );
  const firstStart =
    38.3 + row1 + 14.25 + row2 + (options.hasCorrection ? 42 : 0) + 15 + 34.8;
  const contStart = 38.3 + 29.5 + 3 + 34.8;
  const closingPts = estimateClosingPoints(
    copyBlocks,
    options.hasDiscount,
    options.hasQr,
  );

  if (items.length === 0) {
    return [
      {
        pageNumber: 1,
        totalPages: 1,
        isFirstPage: true,
        isLastPage: true,
        items: [],
        showClosing: true,
      },
    ];
  }

  const rawPages: PaginatedLineItem[][] = [[]];
  let used = firstStart;
  for (const item of items) {
    const rowPts = estimateRowPoints(item);
    const current = rawPages[rawPages.length - 1];
    if (current.length > 0 && used + rowPts > FLOOR) {
      rawPages.push([item]);
      used = contStart + rowPts;
    } else {
      current.push(item);
      used += rowPts;
    }
  }

  if (used + closingPts > FLOOR) {
    const last = rawPages[rawPages.length - 1];
    rawPages.push(last.length >= 2 ? [last.pop()!] : []);
  }
  const totalPages = rawPages.length;
  return rawPages.map((sliceItems, idx) => ({
    pageNumber: idx + 1,
    totalPages,
    isFirstPage: idx === 0,
    isLastPage: idx === totalPages - 1,
    items: sliceItems,
    showClosing: idx === totalPages - 1,
  }));
}

export function buildQuotationDocumentModel(input: {
  numberLabel: string;
  seller: Party;
  customer?: CustomerRecord | Party;
  issueDate: string;
  expiryDate?: string;
  taxEnabled?: boolean;
  lines: LineItem[];
  notes?: string;
  terms?: string;
}): CustomerDocumentModel {
  const taxEnabled = input.taxEnabled ?? true;
  const metadata: DocumentMetadataRow[] = [
    {
      label: "Quotation number",
      labelAr: "رقم العرض",
      value: input.numberLabel || "Draft",
    },
    {
      label: "Date",
      labelAr: "التاريخ",
      value: formatDocDate(input.issueDate),
    },
  ];

  if (input.expiryDate) {
    metadata.push({
      label: "Valid until",
      labelAr: "صالح حتى",
      value: formatDocDate(input.expiryDate),
    });
  }

  const copyBlocks: DocumentCopyBlock[] = [];
  const noteItems = parseCopyItems(input.notes);
  if (noteItems.length) {
    copyBlocks.push({
      label: "Notes",
      labelAr: "ملاحظات",
      items: noteItems,
    });
  }
  const termItems = parseCopyItems(input.terms);
  if (termItems.length) {
    copyBlocks.push({
      label: "Terms",
      labelAr: "الشروط",
      items: termItems,
    });
  }

  return assembleModel({
    variant: "quotation",
    heading: { english: "QUOTATION", arabic: "عرض سعر" },
    footerKindLabel: "Quotation",
    numberLabel: input.numberLabel || "Draft",
    issueDateDisplay: formatDocDate(input.issueDate),
    seller: input.seller,
    customer: input.customer,
    customerLabel: "Customer",
    customerLabelAr: "العميل",
    metadata,
    lines: input.lines,
    taxEnabled,
    copyBlocks,
  });
}

export function buildInvoiceDocumentModel(input: {
  numberLabel: string;
  seller: Party;
  customer?: CustomerRecord | Party;
  issueDate: string;
  supplyDate?: string;
  dueDate?: string;
  lines: LineItem[];
  notes?: string;
  paymentTerms?: string;
  kind: DocumentKind;
  documentType: FiscalDocumentType;
  originalInvoiceNumber?: string;
  adjustmentReason?: string;
  qrBase64?: string;
}): CustomerDocumentModel {
  const heading = invoiceHeadings[input.documentType][input.kind];
  const numberCopy = documentNumberLabels[input.documentType];
  const metadata: DocumentMetadataRow[] = [
    {
      label: numberCopy.english,
      labelAr: numberCopy.arabic,
      value: input.numberLabel || "Draft",
    },
    {
      label: "Issue date",
      labelAr: "تاريخ الإصدار",
      value: formatDocDate(input.issueDate),
    },
  ];

  if (input.supplyDate) {
    metadata.push({
      label: "Supply date",
      labelAr: "تاريخ التوريد",
      value: formatDocDate(input.supplyDate),
    });
  }
  if (input.documentType === "INVOICE" || input.dueDate) {
    metadata.push({
      label: "Due date",
      labelAr: "تاريخ الاستحقاق",
      value: formatDocDate(input.dueDate),
    });
  }

  const copyBlocks: DocumentCopyBlock[] = [];
  const noteItems = parseCopyItems(input.notes);
  if (noteItems.length) {
    copyBlocks.push({
      label: "Notes",
      labelAr: "ملاحظات",
      items: noteItems,
    });
  }
  const termItems = parseCopyItems(input.paymentTerms);
  if (termItems.length) {
    copyBlocks.push({
      label: "Payment terms",
      labelAr: "شروط الدفع",
      items: termItems,
    });
  }

  const qrImageSource = resolveQrImageSource(input.qrBase64);
  const qrPayload = isRawQrPayload(input.qrBase64)
    ? input.qrBase64.trim()
    : undefined;

  return assembleModel({
    variant: "invoice",
    heading,
    footerKindLabel:
      input.documentType === "CREDIT_NOTE"
        ? "Credit note"
        : input.documentType === "DEBIT_NOTE"
          ? "Debit note"
          : "Tax invoice",
    numberLabel: input.numberLabel || "Draft",
    issueDateDisplay: formatDocDate(input.issueDate),
    seller: input.seller,
    customer: input.customer,
    customerLabel: "Customer",
    customerLabelAr: "العميل",
    metadata,
    lines: input.lines,
    taxEnabled: true,
    copyBlocks,
    correctionNotice: input.originalInvoiceNumber
      ? {
          originalInvoiceNumber: input.originalInvoiceNumber,
          reason: input.adjustmentReason,
        }
      : undefined,
    qrImageSource,
    qrPayload,
  });
}

function assembleModel(params: {
  variant: DocumentVariant;
  heading: DocumentHeading;
  footerKindLabel: string;
  numberLabel: string;
  issueDateDisplay: string;
  seller: Party;
  customer?: CustomerRecord | Party;
  customerLabel: string;
  customerLabelAr: string;
  metadata: DocumentMetadataRow[];
  lines: LineItem[];
  taxEnabled: boolean;
  copyBlocks: DocumentCopyBlock[];
  correctionNotice?: {
    originalInvoiceNumber: string;
    reason?: string;
  };
  qrImageSource?: string;
  qrPayload?: string;
}): CustomerDocumentModel {
  const hasSeller = hasPartyIdentity(params.seller);
  const sellerLines = formatPartyLines(params.seller, true);
  const customerLines = formatPartyLines(params.customer, true);
  const totals = documentTotals({ lines: params.lines }, params.taxEnabled);

  const uniqueRates = new Set(params.lines.map((line) => line.vatRate));
  const uniformVatRate =
    params.taxEnabled && uniqueRates.size === 1
      ? [...uniqueRates][0]
      : params.taxEnabled && params.lines.length === 0
        ? 15
        : null;

  const paginatedItems: PaginatedLineItem[] = params.lines.map(
    (line, index) => {
      const { title, detail } = splitItemDescription(line.description);
      const amounts = lineTotals(line, params.taxEnabled);
      return {
        index: index + 1,
        line,
        title,
        detail,
        amounts,
      };
    },
  );

  const pages = paginateDocument(paginatedItems, params.copyBlocks, {
    metadataCount: params.metadata.length,
    sellerLineCount: sellerLines.length,
    customerLineCount: customerLines.length,
    hasCorrection: Boolean(params.correctionNotice),
    hasDiscount: totals.discount > 0,
    hasQr: Boolean(params.qrImageSource),
  });

  return {
    variant: params.variant,
    heading: params.heading,
    footerKindLabel: params.footerKindLabel,
    numberLabel: params.numberLabel,
    issueDateDisplay: params.issueDateDisplay,
    seller: params.seller,
    hasSeller,
    sellerLines,
    customer: params.customer,
    customerLabel: params.customerLabel,
    customerLabelAr: params.customerLabelAr,
    customerLines,
    metadata: params.metadata,
    taxEnabled: params.taxEnabled,
    uniformVatRate,
    totals,
    copyBlocks: params.copyBlocks,
    correctionNotice: params.correctionNotice,
    qrImageSource: params.qrImageSource,
    qrPayload: params.qrPayload,
    pages,
  };
}
