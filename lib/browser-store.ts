"use client";

import Decimal from "decimal.js";
import { addCalendarDays, riyadhDate, riyadhTime } from "./business-date";
import { documentTotals, isPostedStatus, signedFiscalAmount } from "./calculations";
import { qrPayloadToSvgDataUrl } from "./compliance/qr-image";
import { buildPhase1Qr, decodeTlvBytes } from "./compliance/tlv";
import { validateFiscalDocument } from "./compliance/validator";
import { buildInvoiceXml, ZATCA_GENESIS_PIH } from "./compliance/xml";
import { organisation as defaultOrganisation } from "./data";
import { canReceiveInvoicePayment } from "./invoice-payment-eligibility";
import {
  catalogItemSchema,
  customerSchema,
  invoiceActionSchema,
  invoiceReadySchema,
  invoiceSchema,
  organisationSchema,
  paymentSchema,
  quotationActionSchema,
  quotationReadySchema,
  quotationSchema,
} from "./schemas";
import type {
  AuditRecord,
  CatalogItem,
  CustomerRecord,
  EgsState,
  InvoiceRecord,
  PaymentRecord,
  QuotationRecord,
} from "./product-types";
import type { DocumentKind, FiscalDocument, FiscalDocumentType, LineItem, Party } from "./types";

const STORAGE_KEY = "invoicing_sandbox_workspace_v1";

interface StaticComplianceCheck {
  profile: string;
  kind: "STANDARD" | "SIMPLIFIED";
  documentType: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE";
  invoiceNumber: string;
  httpStatus: number;
  passed: boolean;
  validationStatus: string;
  clearanceStatus: string | null;
  reportingStatus: string | null;
  qrTagCount: number;
  errors: Array<{ code?: string; message: string }>;
  warnings: Array<{ code?: string; message: string }>;
}

interface StaticComplianceSummary {
  connected: boolean;
  environment: "developer-portal" | "simulation" | "production" | null;
  vatNumber: string | null;
  organizationName: string | null;
  serialNumber: string | null;
  certificateSerial: string | null;
  certificateIssuedAt: string | null;
  certificateExpiresAt: string | null;
  hasComplianceCsid: boolean;
  hasProductionCsid: boolean;
  complianceChecksPassed: number;
  complianceChecksTotal: number;
  complianceChecks: StaticComplianceCheck[];
  onboardedAt: string | null;
}

interface BrowserWorkspaceState {
  version: 1;
  organisation: Party;
  customers: CustomerRecord[];
  items: CatalogItem[];
  quotations: QuotationRecord[];
  invoices: InvoiceRecord[];
  payments: PaymentRecord[];
  audit: AuditRecord[];
  egs: EgsState;
  sequences: Record<string, number>;
  complianceSummary: StaticComplianceSummary;
}

let memoryState: BrowserWorkspaceState | null = null;

// Compact synchronous SHA-256 (FIPS 180-4) so hashing works identically in
// browser static mode (even during synchronous seed) and Node/tests.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Bytes(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function sha256HexSync(text: string): string {
  return Array.from(sha256Bytes(text))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function sha256Base64Sync(text: string): string {
  const bytes = sha256Bytes(text);
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
}

function emptyCustomerPlaceholder(): CustomerRecord {
  return {
    id: "",
    name: "Customer not selected",
    status: "ACTIVE",
    outstanding: 0,
    createdAt: new Date().toISOString(),
  };
}

function decodeQrTags(qrBase64: string) {
  const decoder = new TextDecoder("utf-8");
  return decodeTlvBytes(qrBase64).map(({ tag, bytes }) => ({
    tag,
    byteLength: bytes.length,
    preview:
      tag <= 7
        ? decoder.decode(bytes)
        : Array.from(bytes)
            .slice(0, 16)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("") + (bytes.length > 16 ? "…" : ""),
  }));
}

function createInitialState(): BrowserWorkspaceState {
  const stamp = new Date().toISOString();
  const today = riyadhDate();
  const issueTime = riyadhTime();
  const inFourteen = addCalendarDays(today, 14);
  const inThirty = addCalendarDays(today, 30);
  const year = today.slice(0, 4);

  const customers: CustomerRecord[] = [
    {
      id: "cus_souq",
      name: "Souq Online LLC",
      nameAr: "شركة سوق أونلاين",
      email: "accounts@souqonline.sa",
      phone: "+966 50 123 4567",
      vatNumber: "310987654300003",
      additionalIdType: "CRN",
      additionalId: "1010468291",
      address: {
        street: "Tahlia Street",
        buildingNumber: "8124",
        district: "Al Sulimaniyah",
        city: "Riyadh",
        postalCode: "12223",
        countryCode: "SA",
      },
      status: "ACTIVE",
      outstanding: 0,
      createdAt: stamp,
    },
    {
      id: "cus_safa",
      name: "Al Safa Industrial Group",
      nameAr: "مجموعة الصفا الصناعية",
      email: "finance@alsafa.com",
      phone: "+966 55 234 5678",
      vatNumber: "310456789100003",
      additionalIdType: "CRN",
      additionalId: "4030185621",
      address: {
        street: "Industrial City Road",
        buildingNumber: "1450",
        district: "Second Industrial",
        city: "Dammam",
        postalCode: "34334",
        countryCode: "SA",
      },
      status: "ACTIVE",
      outstanding: 0,
      createdAt: stamp,
    },
    {
      id: "cus_masar",
      name: "Masar Atelier",
      nameAr: "مشغل مسار",
      email: "hello@masar.sa",
      phone: "+966 54 987 6543",
      address: {
        street: "Prince Sultan Road",
        buildingNumber: "5310",
        district: "Al Zahra",
        city: "Jeddah",
        postalCode: "23425",
        countryCode: "SA",
      },
      status: "ACTIVE",
      outstanding: 0,
      createdAt: stamp,
    },
  ];

  const items: CatalogItem[] = [
    {
      id: "itm_impl",
      sku: "SRV-001",
      name: "Commerce platform implementation",
      description: "Full platform setup, ZATCA Phase 2 integration, and launch",
      unitCode: "PCE",
      unitPrice: 16000,
      vatCategory: "S",
      vatRate: 15,
      active: true,
      createdAt: stamp,
    },
    {
      id: "itm_consult",
      sku: "SRV-002",
      name: "Operations consulting",
      description: "Advisory and process implementation billed by the hour",
      unitCode: "HUR",
      unitPrice: 700,
      vatCategory: "S",
      vatRate: 15,
      active: true,
      createdAt: stamp,
    },
    {
      id: "itm_retainer",
      sku: "SRV-003",
      name: "Monthly service retainer",
      description: "Ongoing engineering support and compliance maintenance",
      unitCode: "MON",
      unitPrice: 4800,
      vatCategory: "S",
      vatRate: 15,
      active: true,
      createdAt: stamp,
    },
  ];

  const quoteLines: LineItem[] = [
    {
      id: "line_q1",
      description:
        "Operations consulting\nDiscovery, architecture review, and ZATCA Phase 2 rollout plan.",
      quantity: 30,
      unitCode: "HUR",
      unitPrice: 700,
      discount: 0,
      vatCategory: "S",
      vatRate: 15,
    },
  ];
  const qt = documentTotals({ lines: quoteLines });
  const quotations: QuotationRecord[] = [
    {
      id: "quo_0001",
      number: `QUO-${year}-0001`,
      customerId: "cus_safa",
      customer: customers[1],
      issueDate: today,
      expiryDate: inFourteen,
      taxEnabled: true,
      status: "SENT",
      currency: "SAR",
      lines: quoteLines,
      notes: "Includes discovery workshops and UBL 2.1 validation checklist.",
      terms: "Valid for 14 days.\n50% advance, 50% on delivery.",
      subtotal: qt.taxable,
      vatTotal: qt.vat,
      total: qt.total,
      createdAt: stamp,
      updatedAt: stamp,
    },
  ];

  const draftLines: LineItem[] = [
    {
      id: "line_i1",
      description:
        "Commerce platform implementation\nPhase 2 e-invoicing setup, XML signing, and QR verification.",
      quantity: 1,
      unitCode: "PCE",
      unitPrice: 16000,
      discount: 0,
      vatCategory: "S",
      vatRate: 15,
    },
  ];
  const draftTotals = documentTotals({ lines: draftLines });

  const issuedLines: LineItem[] = [
    {
      id: "line_i2",
      description:
        "Monthly service retainer\nOngoing compliance maintenance, UBL 2.1 checks, and QR monitoring.",
      quantity: 1,
      unitCode: "MON",
      unitPrice: 4800,
      discount: 0,
      vatCategory: "S",
      vatRate: 15,
    },
  ];
  const issuedTotals = documentTotals({ lines: issuedLines });
  const issuedUuid = "f6d9d2a0-4e3b-4c56-9a8d-7c6b5a4e3d21";
  const issuedFiscal: FiscalDocument = {
    id: "inv_0002",
    number: `INV-${year}-0002`,
    uuid: issuedUuid,
    kind: "SIMPLIFIED",
    documentType: "INVOICE",
    status: "SANDBOX_ISSUED",
    seller: defaultOrganisation,
    customer: customers[2],
    issueDate: today,
    issueTime,
    supplyDate: today,
    currency: "SAR",
    taxCurrency: "SAR",
    paymentMeans: "10",
    counter: 1,
    previousHash: ZATCA_GENESIS_PIH,
    complianceVersion: "ZATCA-PHASE2-V2",
    lines: issuedLines,
  };
  const issuedXml = buildInvoiceXml(issuedFiscal);
  const issuedXmlHash = sha256HexSync(issuedXml);
  const issuedOfficialHash = sha256Base64Sync(issuedXml);
  const issuedQr = buildPhase1Qr({
    sellerName: defaultOrganisation.name,
    vatNumber: defaultOrganisation.vatNumber || "310123456700003",
    timestamp: `${today}T${issueTime}`,
    invoiceTotal: issuedTotals.total.toFixed(2),
    vatTotal: issuedTotals.vat.toFixed(2),
  });

  const invoices: InvoiceRecord[] = [
    {
      id: "inv_0001",
      number: `INV-${year}-0001`,
      customerId: "cus_souq",
      customer: customers[0],
      seller: defaultOrganisation,
      kind: "STANDARD",
      documentType: "INVOICE",
      status: "DRAFT",
      paymentStatus: "UNPAID",
      issueDate: today,
      supplyDate: today,
      dueDate: inThirty,
      currency: "SAR",
      lines: draftLines,
      notes: "Sandbox draft ready to edit, issue, or download as a bilingual A4 PDF.",
      paymentTerms: "Payment due in 30 days.",
      subtotal: draftTotals.taxable,
      vatTotal: draftTotals.vat,
      total: draftTotals.total,
      paidAmount: 0,
      badDebtAmount: 0,
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: "inv_0002",
      number: `INV-${year}-0002`,
      customerId: "cus_masar",
      customer: customers[2],
      seller: defaultOrganisation,
      kind: "SIMPLIFIED",
      documentType: "INVOICE",
      status: "SANDBOX_ISSUED",
      paymentStatus: "UNPAID",
      issueDate: today,
      supplyDate: today,
      dueDate: inFourteen,
      currency: "SAR",
      lines: issuedLines,
      notes: "Issued sample with UBL 2.1 XML, SHA-256 hash, and scannable ZATCA TLV QR.",
      paymentTerms: "Paid on receipt.",
      subtotal: issuedTotals.taxable,
      vatTotal: issuedTotals.vat,
      total: issuedTotals.total,
      paidAmount: 0,
      badDebtAmount: 0,
      uuid: issuedUuid,
      counter: 1,
      previousHash: ZATCA_GENESIS_PIH,
      xmlHash: issuedXmlHash,
      archivedXml: issuedXml,
      officialHash: issuedOfficialHash,
      qrBase64: issuedQr,
      reportingDeadline: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      immutableAt: stamp,
      createdAt: stamp,
      updatedAt: stamp,
    },
  ];

  return {
    version: 1,
    organisation: structuredClone(defaultOrganisation),
    customers,
    items,
    quotations,
    invoices,
    payments: [],
    audit: [
      {
        id: makeUuid(),
        eventType: "INVOICE_ISSUED",
        aggregateType: "INVOICE",
        aggregateId: "inv_0002",
        actorId: "system",
        objectHash: issuedXmlHash,
        metadata: { number: `INV-${year}-0002`, mode: "BROWSER_SANDBOX" },
        occurredAt: stamp,
      },
      {
        id: makeUuid(),
        eventType: "WORKSPACE_SEEDED",
        aggregateType: "WORKSPACE",
        aggregateId: "default",
        actorId: "system",
        objectHash: sha256HexSync("seeded"),
        metadata: { customers: 3, quotations: 1, invoices: 2, mode: "STATIC_SANDBOX" },
        occurredAt: stamp,
      },
    ],
    egs: {
      id: "egs_demo",
      environment: "SANDBOX",
      qualification_status: "NOT_STARTED",
      last_counter: 1,
      last_invoice_hash: issuedOfficialHash,
      csid_status: "NOT_CONNECTED",
      certificate_expires_at: null,
      updated_at: stamp,
    },
    sequences: {
      [`quotations:${year}`]: 2,
      [`invoices:${year}`]: 3,
    },
    complianceSummary: {
      connected: false,
      environment: null,
      vatNumber: null,
      organizationName: null,
      serialNumber: null,
      certificateSerial: null,
      certificateIssuedAt: null,
      certificateExpiresAt: null,
      hasComplianceCsid: false,
      hasProductionCsid: false,
      complianceChecksPassed: 0,
      complianceChecksTotal: 6,
      complianceChecks: [],
      onboardedAt: null,
    },
  };
}

function loadState(): BrowserWorkspaceState {
  if (memoryState) return memoryState;
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as BrowserWorkspaceState;
        if (parsed && parsed.version === 1 && Array.isArray(parsed.invoices)) {
          memoryState = parsed;
          return memoryState;
        }
      }
    } catch {
      /* Fall back to fresh seed. */
    }
  }
  memoryState = createInitialState();
  saveState(memoryState);
  return memoryState;
}

function saveState(state: BrowserWorkspaceState) {
  memoryState = state;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* Ignore storage quota errors. */
    }
  }
}

export function resetBrowserDemoWorkspace(): void {
  const fresh = createInitialState();
  saveState(fresh);
}

function logAudit(
  state: BrowserWorkspaceState,
  eventType: string,
  aggregateType: string,
  aggregateId: string,
  payload: unknown,
  metadata: Record<string, unknown> = {},
) {
  state.audit.unshift({
    id: makeUuid(),
    eventType,
    aggregateType,
    aggregateId,
    actorId: "sandbox-user",
    objectHash: sha256HexSync(JSON.stringify(payload)),
    metadata,
    occurredAt: new Date().toISOString(),
  });
}

function allocateNumber(
  state: BrowserWorkspaceState,
  bucket: "quotations" | "invoices",
  prefix: string,
) {
  const year = riyadhDate().slice(0, 4);
  const key = `${bucket}:${year}`;
  const current = state.sequences[key] ?? 1;
  state.sequences[key] = current + 1;
  return `${prefix}-${year}-${String(current).padStart(4, "0")}`;
}

function recalcCustomerOutstanding(state: BrowserWorkspaceState) {
  for (const customer of state.customers) {
    const balance = state.invoices
      .filter((inv) => inv.customerId === customer.id && isPostedStatus(inv.status))
      .reduce((sum, inv) => {
        const open = Math.max(0, inv.total - inv.paidAmount - inv.badDebtAmount);
        return sum.plus(signedFiscalAmount(inv.documentType, open));
      }, new Decimal(0));
    customer.outstanding = Number(balance.toDecimalPlaces(2));
  }
}

function snapshot(state: BrowserWorkspaceState) {
  recalcCustomerOutstanding(state);
  return {
    storage: { mode: "local" as const, durable: false },
    customers: structuredClone(state.customers),
    items: structuredClone(state.items),
    quotations: structuredClone(state.quotations),
    invoices: structuredClone(state.invoices),
    payments: structuredClone(state.payments),
    audit: structuredClone(state.audit.slice(0, 200)),
    egs: structuredClone(state.egs),
    organisation: structuredClone(state.organisation),
  };
}

function clean(value?: string) {
  const text = value?.trim();
  return text ? text : undefined;
}

function issueInvoiceRecord(
  state: BrowserWorkspaceState,
  invoice: InvoiceRecord,
  options?: { recordVerification?: boolean },
): InvoiceRecord {
  if (invoice.immutableAt) {
    if (options?.recordVerification && !invoice.zatcaResponse) {
      const stamp = new Date().toISOString();
      invoice.zatcaResponse = {
        schemaVersion: 1,
        outcome: "SUCCESS",
        officialRejection: false,
        invoiceStatus: null,
        code: null,
        error: null,
        processedAt: stamp,
        received: true,
        httpStatus: 200,
        requestId: null,
        environment: "developer-portal",
        clearanceStatus: invoice.kind === "STANDARD" ? "LOCAL_VALIDATED" : null,
        reportingStatus: invoice.kind === "SIMPLIFIED" ? "LOCAL_VALIDATED" : null,
        clearedInvoice: null,
        validationResults: { status: "PASS", infoMessages: [], warningMessages: [], errorMessages: [] },
        clientError: null,
        rawBody: null,
      };
      invoice.zatcaResponseAt = stamp;
      invoice.updatedAt = stamp;
    }
    return invoice;
  }

  invoiceReadySchema.parse({
    customerId: invoice.customerId,
    kind: invoice.kind,
    issueDate: invoice.issueDate,
    supplyDate: invoice.supplyDate || undefined,
    dueDate: invoice.dueDate || undefined,
    lines: invoice.lines,
    notes: invoice.notes,
    paymentTerms: invoice.paymentTerms,
    quotationId: invoice.quotationId,
  });

  const customer = state.customers.find((c) => c.id === invoice.customerId);
  if (!customer) throw new Error("Select a customer before issuing.");

  const stamp = new Date().toISOString();
  const issueTime = riyadhTime();
  const uuid = makeUuid();
  const counter = state.egs.last_counter + 1;
  const previousHash = state.egs.last_invoice_hash || ZATCA_GENESIS_PIH;

  const fiscal: FiscalDocument = {
    id: invoice.id,
    number: invoice.number,
    uuid,
    kind: invoice.kind,
    documentType: invoice.documentType,
    status: "VALIDATED",
    seller: structuredClone(state.organisation),
    customer: structuredClone(customer),
    issueDate: invoice.issueDate,
    issueTime,
    supplyDate: invoice.supplyDate || invoice.issueDate,
    currency: "SAR",
    taxCurrency: "SAR",
    paymentMeans: "30",
    counter,
    previousHash,
    originalInvoiceNumber: invoice.originalInvoiceNumber,
    adjustmentReason: invoice.adjustmentReason,
    complianceVersion: "ZATCA-PHASE2-V2",
    lines: invoice.lines,
  };

  const issues = validateFiscalDocument(fiscal).filter((i) => i.severity === "ERROR");
  if (issues.length > 0) {
    throw new Error(issues.map((i) => i.message).join(" · "));
  }

  const xml = buildInvoiceXml(fiscal);
  const xmlHash = sha256HexSync(xml);
  const officialHash = sha256Base64Sync(xml);
  const qrBase64 = buildPhase1Qr({
    sellerName: state.organisation.name,
    vatNumber: state.organisation.vatNumber || "310123456700003",
    timestamp: `${invoice.issueDate}T${issueTime}`,
    invoiceTotal: invoice.total.toFixed(2),
    vatTotal: invoice.vatTotal.toFixed(2),
  });

  invoice.seller = structuredClone(state.organisation);
  invoice.customer = structuredClone(customer);
  invoice.status = "SANDBOX_ISSUED";
  invoice.uuid = uuid;
  invoice.counter = counter;
  invoice.previousHash = previousHash;
  invoice.xmlHash = xmlHash;
  invoice.archivedXml = xml;
  invoice.officialHash = officialHash;
  invoice.officialArtifactAt = stamp;
  invoice.qrBase64 = qrBase64;
  invoice.reportingDeadline =
    invoice.kind === "SIMPLIFIED"
      ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      : undefined;
  invoice.immutableAt = stamp;
  invoice.updatedAt = stamp;

  if (options?.recordVerification) {
    invoice.zatcaResponse = {
      schemaVersion: 1,
      outcome: "SUCCESS",
      officialRejection: false,
      invoiceStatus: null,
      code: null,
      error: null,
      processedAt: stamp,
      received: true,
      httpStatus: 200,
      requestId: null,
      environment: "developer-portal",
      clearanceStatus: invoice.kind === "STANDARD" ? "LOCAL_VALIDATED" : null,
      reportingStatus: invoice.kind === "SIMPLIFIED" ? "LOCAL_VALIDATED" : null,
      clearedInvoice: null,
      validationResults: { status: "PASS", infoMessages: [], warningMessages: [], errorMessages: [] },
      clientError: null,
      rawBody: null,
    };
    invoice.zatcaResponseAt = stamp;
  }

  state.egs.last_counter = counter;
  state.egs.last_invoice_hash = officialHash;
  state.egs.updated_at = stamp;

  logAudit(state, "INVOICE_ISSUED", "INVOICE", invoice.id, {
    number: invoice.number,
    counter,
    xmlHash,
  });

  return invoice;
}

function buildSampleComplianceDoc(
  org: Party,
  kind: "STANDARD" | "SIMPLIFIED",
  documentType: FiscalDocumentType,
  counter: number,
  useSandboxTestVat: boolean,
): FiscalDocument {
  const issueDate = riyadhDate();
  const issueTime = riyadhTime();
  const vatNumber = useSandboxTestVat
    ? "399999999900003"
    : org.vatNumber?.trim() || "310123456700003";
  const prefix =
    documentType === "CREDIT_NOTE"
      ? "CN"
      : documentType === "DEBIT_NOTE"
        ? "DN"
        : "INV";

  return {
    id: `sample_${counter}`,
    number: `${prefix}-${issueDate.replace(/-/g, "")}-${String(counter).padStart(4, "0")}`,
    uuid: makeUuid(),
    kind,
    documentType,
    status: "VALIDATED",
    seller: {
      name: org.name?.trim() || defaultOrganisation.name,
      vatNumber,
      additionalIdType: org.additionalIdType || "CRN",
      additionalId: org.additionalId?.trim() || "1010789456",
      address: {
        street: org.address?.street?.trim() || "King Fahd Road",
        buildingNumber:
          org.address?.buildingNumber?.trim() &&
          /^\d{4}$/.test(org.address.buildingNumber.trim())
            ? org.address.buildingNumber.trim()
            : "2387",
        district: org.address?.district?.trim() || "Al Olaya",
        city: org.address?.city?.trim() || "Riyadh",
        postalCode:
          org.address?.postalCode?.trim() &&
          /^\d{5}$/.test(org.address.postalCode.trim())
            ? org.address.postalCode.trim()
            : "12214",
        countryCode: "SA",
      },
    },
    customer:
      kind === "STANDARD"
        ? {
            name: "Souq Online LLC",
            vatNumber: "310987654300003",
            additionalIdType: "CRN",
            additionalId: "1010468291",
            address: {
              street: "Tahlia Street",
              buildingNumber: "8124",
              district: "Al Sulimaniyah",
              city: "Riyadh",
              postalCode: "12223",
              countryCode: "SA",
            },
          }
        : { name: "Walk-in Customer" },
    issueDate,
    issueTime,
    supplyDate: issueDate,
    currency: "SAR",
    taxCurrency: "SAR",
    paymentMeans: "10",
    counter,
    previousHash: ZATCA_GENESIS_PIH,
    originalInvoiceNumber:
      documentType === "INVOICE" ? undefined : `INV-${issueDate.slice(0, 4)}-0001`,
    adjustmentReason:
      documentType === "INVOICE"
        ? undefined
        : documentType === "CREDIT_NOTE"
          ? "Returned line item adjustment"
          : "Additional service scope adjustment",
    complianceVersion: "ZATCA-PHASE2-V2",
    lines: [
      {
        id: "1",
        description: "Professional consulting & implementation",
        quantity: 1,
        unitCode: "PCE",
        unitPrice: 200,
        discount: 0,
        vatCategory: "S",
        vatRate: 15,
      },
    ],
  };
}

function runBrowserComplianceChecks(
  state: BrowserWorkspaceState,
  environment: "developer-portal" | "simulation" | "production",
  useSandboxTestVat: boolean,
) {
  const profiles: Array<{
    profile: string;
    kind: "STANDARD" | "SIMPLIFIED";
    documentType: FiscalDocumentType;
  }> = [
    { profile: "Standard Tax Invoice (388)", kind: "STANDARD", documentType: "INVOICE" },
    { profile: "Standard Credit Note (381)", kind: "STANDARD", documentType: "CREDIT_NOTE" },
    { profile: "Standard Debit Note (383)", kind: "STANDARD", documentType: "DEBIT_NOTE" },
    { profile: "Simplified Tax Invoice (388)", kind: "SIMPLIFIED", documentType: "INVOICE" },
    { profile: "Simplified Credit Note (381)", kind: "SIMPLIFIED", documentType: "CREDIT_NOTE" },
    { profile: "Simplified Debit Note (383)", kind: "SIMPLIFIED", documentType: "DEBIT_NOTE" },
  ];

  const checks: StaticComplianceCheck[] = profiles.map((item, idx) => {
    const doc = buildSampleComplianceDoc(
      state.organisation,
      item.kind,
      item.documentType,
      idx + 1,
      useSandboxTestVat,
    );
    const issues = validateFiscalDocument(doc);
    const errors = issues
      .filter((i) => i.severity === "ERROR")
      .map((i) => ({ code: i.code, message: i.message }));
    const warnings = issues
      .filter((i) => i.severity === "WARNING")
      .map((i) => ({ code: i.code, message: i.message }));
    const xml = buildInvoiceXml(doc);
    const totals = documentTotals(doc);
    const qr = buildPhase1Qr({
      sellerName: doc.seller.name,
      vatNumber: doc.seller.vatNumber || "399999999900003",
      timestamp: `${doc.issueDate}T${doc.issueTime}`,
      invoiceTotal: totals.total.toFixed(2),
      vatTotal: totals.vat.toFixed(2),
    });
    const tags = decodeTlvBytes(qr);
    const passed = errors.length === 0 && xml.includes("urn:oasis:names:specification:ubl:schema:xsd:Invoice-2");

    return {
      profile: item.profile,
      kind: item.kind,
      documentType: item.documentType,
      invoiceNumber: doc.number,
      httpStatus: 200,
      passed,
      validationStatus: passed ? "PASS" : "FAILED",
      clearanceStatus: item.kind === "STANDARD" ? (passed ? "LOCAL_PASS" : "FAILED") : null,
      reportingStatus: item.kind === "SIMPLIFIED" ? (passed ? "LOCAL_PASS" : "FAILED") : null,
      qrTagCount: tags.length,
      errors,
      warnings,
    };
  });

  const passedCount = checks.filter((c) => c.passed).length;
  const nowIso = new Date().toISOString();
  const vatNumber = useSandboxTestVat
    ? "399999999900003"
    : state.organisation.vatNumber || "310123456700003";

  const summary: StaticComplianceSummary = {
    connected: passedCount === checks.length,
    environment,
    vatNumber,
    organizationName: state.organisation.name || defaultOrganisation.name,
    serialNumber: "1-INVOICING|2-BROWSER|3-SANDBOX",
    certificateSerial: "BROWSER-LOCAL-VALIDATOR",
    certificateIssuedAt: nowIso,
    certificateExpiresAt: null,
    hasComplianceCsid: true,
    hasProductionCsid: false,
    complianceChecksPassed: passedCount,
    complianceChecksTotal: checks.length,
    complianceChecks: checks,
    onboardedAt: nowIso,
  };

  state.complianceSummary = summary;
  state.egs.environment = "BROWSER_SANDBOX";
  state.egs.qualification_status =
    passedCount === checks.length ? "LOCAL_VERIFIED" : "FAILED";
  state.egs.csid_status = "SANDBOX_LOCAL";
  state.egs.updated_at = nowIso;

  logAudit(state, "ZATCA_LOCAL_VERIFICATION", "EGS", "egs_demo", {
    passedCount,
    total: checks.length,
  });

  return {
    ok: passedCount === checks.length,
    summary,
    complianceChecks: checks,
  };
}

export async function browserWorkspaceFetch<T = unknown>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const method = (init.method || "GET").toUpperCase();
  const path = url.split("?")[0];
  const body =
    typeof init.body === "string" && init.body.trim()
      ? JSON.parse(init.body)
      : undefined;
  const state = loadState();
  const stamp = new Date().toISOString();

  if (path === "/api/workspace" && method === "GET") {
    return snapshot(state) as T;
  }

  if (path === "/api/organisation") {
    if (method === "GET") return structuredClone(state.organisation) as T;
    if (method === "PATCH") {
      const parsed = organisationSchema.parse(body);
      state.organisation = parsed;
      logAudit(state, "ORGANISATION_UPDATED", "ORGANISATION", "default", parsed);
      saveState(state);
      return structuredClone(parsed) as T;
    }
  }

  if (path === "/api/customers") {
    if (method === "GET") {
      recalcCustomerOutstanding(state);
      return structuredClone(state.customers) as T;
    }
    if (method === "POST") {
      const parsed = customerSchema.parse(body);
      const record: CustomerRecord = {
        id: `cus_${makeUuid().slice(0, 8)}`,
        name: parsed.name.trim(),
        nameAr: clean(parsed.nameAr),
        email: clean(parsed.email),
        phone: clean(parsed.phone),
        vatNumber: clean(parsed.vatNumber),
        additionalIdType: parsed.additionalIdType,
        additionalId: clean(parsed.additionalId),
        address: parsed.address,
        status: "ACTIVE",
        outstanding: 0,
        createdAt: stamp,
      };
      state.customers.unshift(record);
      logAudit(state, "CUSTOMER_CREATED", "CUSTOMER", record.id, record);
      saveState(state);
      return structuredClone(record) as T;
    }
  }

  const customerMatch = path.match(/^\/api\/customers\/([^/]+)$/);
  if (customerMatch && method === "PATCH") {
    const id = decodeURIComponent(customerMatch[1]);
    const existing = state.customers.find((c) => c.id === id);
    if (!existing) throw new Error("Customer not found");
    const parsed = customerSchema.parse(body);
    Object.assign(existing, {
      name: parsed.name.trim(),
      nameAr: clean(parsed.nameAr),
      email: clean(parsed.email),
      phone: clean(parsed.phone),
      vatNumber: clean(parsed.vatNumber),
      additionalIdType: parsed.additionalIdType,
      additionalId: clean(parsed.additionalId),
      address: parsed.address,
    });
    for (const q of state.quotations) {
      if (q.customerId === id) q.customer = structuredClone(existing);
    }
    for (const inv of state.invoices) {
      if (inv.customerId === id && inv.status === "DRAFT") {
        inv.customer = structuredClone(existing);
      }
    }
    logAudit(state, "CUSTOMER_UPDATED", "CUSTOMER", id, existing);
    saveState(state);
    return structuredClone(existing) as T;
  }

  if (path === "/api/items") {
    if (method === "GET") return structuredClone(state.items) as T;
    if (method === "POST") {
      const parsed = catalogItemSchema.parse(body);
      if (
        state.items.some(
          (item) => item.sku.toLowerCase() === parsed.sku.toLowerCase(),
        )
      ) {
        throw new Error(`SKU ${parsed.sku} already exists.`);
      }
      const item: CatalogItem = {
        id: `itm_${makeUuid().slice(0, 8)}`,
        ...parsed,
        active: true,
        createdAt: stamp,
      };
      state.items.unshift(item);
      logAudit(state, "CATALOG_ITEM_CREATED", "CATALOG_ITEM", item.id, item);
      saveState(state);
      return structuredClone(item) as T;
    }
  }

  if (path === "/api/quotations") {
    if (method === "GET") return structuredClone(state.quotations) as T;
    if (method === "POST") {
      const parsed = quotationSchema.parse(body);
      const customer =
        state.customers.find((c) => c.id === parsed.customerId) ??
        emptyCustomerPlaceholder();
      const taxEnabled = parsed.taxEnabled ?? true;
      const totals = documentTotals({ lines: parsed.lines }, taxEnabled);
      const record: QuotationRecord = {
        id: `quo_${makeUuid().slice(0, 8)}`,
        number: allocateNumber(state, "quotations", "QUO"),
        customerId: customer.id,
        customer: structuredClone(customer),
        issueDate: parsed.issueDate || riyadhDate(),
        expiryDate: parsed.expiryDate || undefined,
        taxEnabled,
        status: "DRAFT",
        currency: "SAR",
        lines: parsed.lines,
        notes: parsed.notes ?? "",
        terms: parsed.terms ?? "",
        subtotal: totals.taxable,
        vatTotal: totals.vat,
        total: totals.total,
        createdAt: stamp,
        updatedAt: stamp,
      };
      state.quotations.unshift(record);
      logAudit(state, "QUOTATION_CREATED", "QUOTATION", record.id, record);
      saveState(state);
      return structuredClone(record) as T;
    }
  }

  const quoteMatch = path.match(/^\/api\/quotations\/([^/]+)$/);
  if (quoteMatch) {
    const id = decodeURIComponent(quoteMatch[1]);
    const idx = state.quotations.findIndex((q) => q.id === id);
    if (idx === -1) throw new Error("Quotation not found");
    const quote = state.quotations[idx];

    if (method === "GET") return structuredClone(quote) as T;
    if (method === "DELETE") {
      if (quote.status !== "DRAFT")
        throw new Error("Only draft quotations can be deleted.");
      state.quotations.splice(idx, 1);
      logAudit(state, "QUOTATION_DELETED", "QUOTATION", id, { number: quote.number });
      saveState(state);
      return undefined as T;
    }
    if (method === "PATCH") {
      if (quote.status !== "DRAFT")
        throw new Error("Only draft quotations can be edited.");
      const parsed = quotationSchema.parse(body);
      const customer =
        state.customers.find((c) => c.id === parsed.customerId) ??
        emptyCustomerPlaceholder();
      const taxEnabled = parsed.taxEnabled ?? true;
      const totals = documentTotals({ lines: parsed.lines }, taxEnabled);
      Object.assign(quote, {
        customerId: customer.id,
        customer: structuredClone(customer),
        issueDate: parsed.issueDate || quote.issueDate,
        expiryDate: parsed.expiryDate || undefined,
        taxEnabled,
        lines: parsed.lines,
        notes: parsed.notes ?? "",
        terms: parsed.terms ?? "",
        subtotal: totals.taxable,
        vatTotal: totals.vat,
        total: totals.total,
        updatedAt: stamp,
      });
      logAudit(state, "QUOTATION_UPDATED", "QUOTATION", id, quote);
      saveState(state);
      return structuredClone(quote) as T;
    }
    if (method === "POST") {
      const action = quotationActionSchema.parse(body);
      if (action.action === "duplicate") {
        const copy: QuotationRecord = {
          ...structuredClone(quote),
          id: `quo_${makeUuid().slice(0, 8)}`,
          number: allocateNumber(state, "quotations", "QUO"),
          status: "DRAFT",
          convertedInvoiceId: undefined,
          createdAt: stamp,
          updatedAt: stamp,
        };
        state.quotations.unshift(copy);
        logAudit(state, "QUOTATION_DUPLICATED", "QUOTATION", copy.id, { from: id });
        saveState(state);
        return structuredClone(copy) as T;
      }
      if (action.action === "transition") {
        if (action.status === "SENT" || action.status === "ACCEPTED") {
          quotationReadySchema.parse({
            customerId: quote.customerId,
            issueDate: quote.issueDate,
            expiryDate: quote.expiryDate ?? "",
            taxEnabled: quote.taxEnabled,
            lines: quote.lines,
            notes: quote.notes,
            terms: quote.terms,
          });
        }
        quote.status = action.status;
        quote.updatedAt = stamp;
        logAudit(state, `QUOTATION_${action.status}`, "QUOTATION", id, { status: action.status });
        saveState(state);
        return structuredClone(quote) as T;
      }
      if (action.action === "convert") {
        quotationReadySchema.parse({
          customerId: quote.customerId,
          issueDate: quote.issueDate,
          expiryDate: quote.expiryDate ?? "",
          taxEnabled: quote.taxEnabled,
          lines: quote.lines,
          notes: quote.notes,
          terms: quote.terms,
        });
        const today = riyadhDate();
        const totals = documentTotals({ lines: quote.lines }, true);
        const invoice: InvoiceRecord = {
          id: `inv_${makeUuid().slice(0, 8)}`,
          number: allocateNumber(state, "invoices", "INV"),
          customerId: quote.customerId,
          customer: structuredClone(quote.customer),
          seller: structuredClone(state.organisation),
          kind: action.kind,
          documentType: "INVOICE",
          status: "DRAFT",
          paymentStatus: "UNPAID",
          issueDate: today,
          supplyDate: today,
          dueDate: addCalendarDays(today, 30),
          currency: "SAR",
          lines: quote.lines.map((l) => ({ ...l, id: makeUuid() })),
          notes: quote.notes,
          paymentTerms: quote.terms || "Payment due in 30 days.",
          subtotal: totals.taxable,
          vatTotal: totals.vat,
          total: totals.total,
          paidAmount: 0,
          badDebtAmount: 0,
          quotationId: quote.id,
          createdAt: stamp,
          updatedAt: stamp,
        };
        state.invoices.unshift(invoice);
        quote.status = "CONVERTED";
        quote.convertedInvoiceId = invoice.id;
        quote.updatedAt = stamp;
        logAudit(state, "QUOTATION_CONVERTED", "QUOTATION", id, { invoiceId: invoice.id });
        saveState(state);
        return structuredClone(invoice) as T;
      }
    }
  }

  if (path === "/api/invoices") {
    if (method === "GET") return structuredClone(state.invoices) as T;
    if (method === "POST") {
      const parsed = invoiceSchema.parse(body);
      const customer =
        state.customers.find((c) => c.id === parsed.customerId) ??
        emptyCustomerPlaceholder();
      const totals = documentTotals({ lines: parsed.lines }, true);
      const record: InvoiceRecord = {
        id: `inv_${makeUuid().slice(0, 8)}`,
        number: allocateNumber(state, "invoices", "INV"),
        customerId: customer.id,
        customer: structuredClone(customer),
        seller: structuredClone(state.organisation),
        kind: parsed.kind,
        documentType: "INVOICE",
        status: "DRAFT",
        paymentStatus: "UNPAID",
        issueDate: parsed.issueDate || riyadhDate(),
        supplyDate: parsed.supplyDate || undefined,
        dueDate: parsed.dueDate || undefined,
        currency: "SAR",
        lines: parsed.lines,
        notes: parsed.notes ?? "",
        paymentTerms: parsed.paymentTerms ?? "",
        subtotal: totals.taxable,
        vatTotal: totals.vat,
        total: totals.total,
        paidAmount: 0,
        badDebtAmount: 0,
        quotationId: parsed.quotationId,
        createdAt: stamp,
        updatedAt: stamp,
      };
      state.invoices.unshift(record);
      logAudit(state, "INVOICE_CREATED", "INVOICE", record.id, record);
      saveState(state);
      return structuredClone(record) as T;
    }
  }

  const invoiceMatch = path.match(/^\/api\/invoices\/([^/]+)$/);
  if (invoiceMatch) {
    const id = decodeURIComponent(invoiceMatch[1]);
    const idx = state.invoices.findIndex((inv) => inv.id === id);
    if (idx === -1) throw new Error("Invoice not found");
    const invoice = state.invoices[idx];

    if (method === "GET") return structuredClone(invoice) as T;
    if (method === "DELETE") {
      if (invoice.status !== "DRAFT" || invoice.immutableAt)
        throw new Error("Issued invoices cannot be deleted.");
      state.invoices.splice(idx, 1);
      logAudit(state, "INVOICE_DELETED", "INVOICE", id, { number: invoice.number });
      saveState(state);
      return undefined as T;
    }
    if (method === "PATCH") {
      if (invoice.status !== "DRAFT" || invoice.immutableAt)
        throw new Error("Issued invoices cannot be edited.");
      const parsed = invoiceSchema.parse(body);
      const customer =
        state.customers.find((c) => c.id === parsed.customerId) ??
        emptyCustomerPlaceholder();
      const totals = documentTotals({ lines: parsed.lines }, true);
      Object.assign(invoice, {
        customerId: customer.id,
        customer: structuredClone(customer),
        kind: parsed.kind,
        issueDate: parsed.issueDate || invoice.issueDate,
        supplyDate: parsed.supplyDate || undefined,
        dueDate: parsed.dueDate || undefined,
        lines: parsed.lines,
        notes: parsed.notes ?? "",
        paymentTerms: parsed.paymentTerms ?? "",
        subtotal: totals.taxable,
        vatTotal: totals.vat,
        total: totals.total,
        updatedAt: stamp,
      });
      logAudit(state, "INVOICE_UPDATED", "INVOICE", id, invoice);
      saveState(state);
      return structuredClone(invoice) as T;
    }
    if (method === "POST") {
      const action = invoiceActionSchema.parse(body);
      if (action.action === "issue-sandbox") {
        issueInvoiceRecord(state, invoice);
        saveState(state);
        return structuredClone(invoice) as T;
      }
      if (action.action === "duplicate") {
        const today = riyadhDate();
        const copy: InvoiceRecord = {
          ...structuredClone(invoice),
          id: `inv_${makeUuid().slice(0, 8)}`,
          number: allocateNumber(state, "invoices", "INV"),
          documentType: "INVOICE",
          status: "DRAFT",
          paymentStatus: "UNPAID",
          issueDate: today,
          supplyDate: today,
          dueDate: addCalendarDays(today, 30),
          paidAmount: 0,
          badDebtAmount: 0,
          badDebtAt: undefined,
          quotationId: undefined,
          originalInvoiceId: undefined,
          originalInvoiceNumber: undefined,
          adjustmentReason: undefined,
          uuid: undefined,
          counter: undefined,
          previousHash: undefined,
          xmlHash: undefined,
          archivedXml: undefined,
          officialHash: undefined,
          signedXml: undefined,
          officialArtifactAt: undefined,
          qrBase64: undefined,
          reportingDeadline: undefined,
          zatcaRequestId: undefined,
          zatcaResponse: undefined,
          clearedInvoice: undefined,
          zatcaResponseAt: undefined,
          submissionLastError: undefined,
          immutableAt: undefined,
          createdAt: stamp,
          updatedAt: stamp,
        };
        state.invoices.unshift(copy);
        logAudit(state, "INVOICE_DUPLICATED", "INVOICE", copy.id, { from: id });
        saveState(state);
        return structuredClone(copy) as T;
      }
      if (action.action === "record-bad-debt") {
        if (!canReceiveInvoicePayment(invoice))
          throw new Error("Bad debt can only be recorded on open collectable invoices.");
        const open = Math.max(0, invoice.total - invoice.paidAmount - invoice.badDebtAmount);
        invoice.badDebtAmount = Number(
          new Decimal(invoice.badDebtAmount).plus(open).toDecimalPlaces(2),
        );
        invoice.badDebtAt = stamp;
        invoice.paymentStatus = "WRITTEN_OFF";
        invoice.updatedAt = stamp;
        logAudit(state, "INVOICE_BAD_DEBT_RECORDED", "INVOICE", id, { open });
        saveState(state);
        return structuredClone(invoice) as T;
      }
      if (action.action === "create-note") {
        if (!invoice.immutableAt || invoice.documentType !== "INVOICE") {
          throw new Error("Credit and debit notes can only reference issued invoices.");
        }
        const today = riyadhDate();
        const prefix = action.type === "CREDIT_NOTE" ? "CN" : "DN";
        const note: InvoiceRecord = {
          id: `inv_${makeUuid().slice(0, 8)}`,
          number: allocateNumber(state, "invoices", prefix),
          customerId: invoice.customerId,
          customer: structuredClone(invoice.customer),
          seller: structuredClone(invoice.seller),
          kind: invoice.kind,
          documentType: action.type,
          status: "DRAFT",
          paymentStatus: "UNPAID",
          issueDate: today,
          supplyDate: today,
          dueDate: action.type === "CREDIT_NOTE" ? undefined : addCalendarDays(today, 30),
          currency: "SAR",
          lines: invoice.lines.map((l) => ({ ...l, id: makeUuid() })),
          notes: invoice.notes,
          paymentTerms: invoice.paymentTerms,
          subtotal: invoice.subtotal,
          vatTotal: invoice.vatTotal,
          total: invoice.total,
          paidAmount: 0,
          badDebtAmount: 0,
          originalInvoiceId: invoice.id,
          originalInvoiceNumber: invoice.number,
          adjustmentReason: action.reason,
          createdAt: stamp,
          updatedAt: stamp,
        };
        state.invoices.unshift(note);
        logAudit(state, `${action.type}_CREATED`, "INVOICE", note.id, {
          originalInvoiceId: invoice.id,
          reason: action.reason,
        });
        saveState(state);
        return structuredClone(note) as T;
      }
    }
  }

  if (path === "/api/payments") {
    if (method === "GET") return structuredClone(state.payments) as T;
    if (method === "POST") {
      if (body?.action === "reverse") {
        const payment = state.payments.find((p) => p.id === body.paymentId);
        if (!payment) throw new Error("Payment not found");
        if (payment.reversedBy || payment.reversalOf)
          throw new Error("Payment was already reversed.");
        const invoice = state.invoices.find((inv) => inv.id === payment.invoiceId);
        if (!invoice) throw new Error("Invoice not found");
        const reversal: PaymentRecord = {
          id: `pay_${makeUuid().slice(0, 8)}`,
          invoiceId: payment.invoiceId,
          invoiceNumber: payment.invoiceNumber,
          customerName: payment.customerName,
          customerId: payment.customerId,
          amount: -Math.abs(payment.amount),
          method: payment.method,
          reference: `Reversal of ${payment.reference}`,
          paidAt: stamp,
          reversalOf: payment.id,
          reversalReason: String(body.reason || "Reversed").trim(),
          createdAt: stamp,
        };
        payment.reversedBy = reversal.id;
        state.payments.unshift(reversal);
        invoice.paidAmount = Math.max(
          0,
          Number(new Decimal(invoice.paidAmount).minus(payment.amount).toDecimalPlaces(2)),
        );
        invoice.paymentStatus =
          invoice.paidAmount <= 0
            ? "UNPAID"
            : invoice.paidAmount >= invoice.total
              ? "PAID"
              : "PARTIALLY_PAID";
        invoice.updatedAt = stamp;
        logAudit(state, "PAYMENT_REVERSED", "PAYMENT", reversal.id, {
          paymentId: payment.id,
          reason: reversal.reversalReason,
        });
        saveState(state);
        return structuredClone(reversal) as T;
      }

      const parsed = paymentSchema.parse(body);
      const invoice = state.invoices.find((inv) => inv.id === parsed.invoiceId);
      if (!invoice) throw new Error("Invoice not found");
      if (!canReceiveInvoicePayment(invoice))
        throw new Error("Payments can only be recorded on open issued invoices.");
      const open = Number(
        new Decimal(invoice.total)
          .minus(invoice.paidAmount)
          .minus(invoice.badDebtAmount)
          .toDecimalPlaces(2),
      );
      if (parsed.amount > open) {
        throw new Error(`Payment exceeds open balance of SAR ${open.toFixed(2)}.`);
      }
      const payment: PaymentRecord = {
        id: `pay_${makeUuid().slice(0, 8)}`,
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        customerName: invoice.customer.name,
        customerId: invoice.customerId,
        amount: parsed.amount,
        method: parsed.method,
        reference: parsed.reference,
        paidAt: parsed.paidAt,
        createdAt: stamp,
      };
      state.payments.unshift(payment);
      invoice.paidAmount = Number(
        new Decimal(invoice.paidAmount).plus(parsed.amount).toDecimalPlaces(2),
      );
      invoice.paymentStatus =
        invoice.paidAmount + invoice.badDebtAmount >= invoice.total - 0.005
          ? "PAID"
          : "PARTIALLY_PAID";
      invoice.updatedAt = stamp;
      logAudit(state, "PAYMENT_RECORDED", "PAYMENT", payment.id, {
        invoiceId: invoice.id,
        amount: parsed.amount,
      });
      saveState(state);
      return structuredClone(payment) as T;
    }
  }

  if (path === "/api/compliance/onboard") {
    if (method === "GET") {
      return structuredClone(state.complianceSummary) as T;
    }
    if (method === "POST") {
      const env =
        (body?.environment as "developer-portal" | "simulation" | "production") ||
        "developer-portal";
      const result = runBrowserComplianceChecks(
        state,
        env,
        Boolean(body?.useSandboxTestVat ?? true),
      );
      saveState(state);
      return result as T;
    }
  }

  if (path === "/api/compliance/submit" && method === "POST") {
    if (body?.mode === "invoice") {
      const invoice = state.invoices.find((inv) => inv.id === body.invoiceId);
      if (!invoice) throw new Error("Invoice not found");
      issueInvoiceRecord(state, invoice, { recordVerification: true });
      saveState(state);
      const qrBase64 = invoice.qrBase64 || "";
      return {
        ok: true,
        invoice: structuredClone(invoice),
        submission: {
          environment: "developer-portal",
          endpoint: "browser-local-validator",
          httpStatus: 200,
          validationStatus: "PASS",
          clearanceStatus: invoice.kind === "STANDARD" ? "LOCAL_VALIDATED" : null,
          reportingStatus: invoice.kind === "SIMPLIFIED" ? "LOCAL_VALIDATED" : null,
          invoiceHash: invoice.officialHash || "",
          qrBase64,
          qrSource: "EGS_PHASE2_SIGNED",
          qrImageSource: qrPayloadToSvgDataUrl(qrBase64),
          qrTags: decodeQrTags(qrBase64),
          errors: [],
          warnings: [],
          note: "Verified locally in the browser (UBL 2.1 XML + SHA-256 hash + TLV QR). Live HTTP submission to gw-fatoora.zatca.gov.sa requires the included Node.js server because ZATCA blocks browser CORS.",
        },
      } as T;
    }

    const kind: DocumentKind = body?.kind === "STANDARD" ? "STANDARD" : "SIMPLIFIED";
    const doc = buildSampleComplianceDoc(state.organisation, kind, "INVOICE", 1, true);
    const issues = validateFiscalDocument(doc);
    const errors = issues
      .filter((i) => i.severity === "ERROR")
      .map((i) => ({ code: i.code, message: i.message }));
    const warnings = issues
      .filter((i) => i.severity === "WARNING")
      .map((i) => ({ code: i.code, message: i.message }));
    const xml = buildInvoiceXml(doc);
    const hashBase64 = sha256Base64Sync(xml);
    const totals = documentTotals(doc);
    const qrBase64 = buildPhase1Qr({
      sellerName: doc.seller.name,
      vatNumber: doc.seller.vatNumber || "399999999900003",
      timestamp: `${doc.issueDate}T${doc.issueTime}`,
      invoiceTotal: totals.total.toFixed(2),
      vatTotal: totals.vat.toFixed(2),
    });

    return {
      ok: errors.length === 0,
      invoiceNumber: doc.number,
      kind,
      uuid: doc.uuid,
      submission: {
        environment: "developer-portal",
        endpoint: "browser-local-validator",
        httpStatus: 200,
        validationStatus: errors.length === 0 ? "PASS" : "FAILED",
        clearanceStatus: kind === "STANDARD" ? "LOCAL_VALIDATED" : null,
        reportingStatus: kind === "SIMPLIFIED" ? "LOCAL_VALIDATED" : null,
        invoiceHash: hashBase64,
        qrBase64,
        qrSource: "EGS_PHASE2_SIGNED",
        qrImageSource: qrPayloadToSvgDataUrl(qrBase64),
        qrTags: decodeQrTags(qrBase64),
        errors,
        warnings,
        note: "Generated and validated UBL 2.1 XML, SHA-256 hash, and TLV QR locally in the browser. Run the Node.js server locally or self-hosted for live XAdES-BES signing & HTTP submission to gw-fatoora.zatca.gov.sa (ZATCA rejects browser CORS).",
      },
    } as T;
  }

  throw new Error(`Unsupported static sandbox request: ${method} ${path}`);
}
