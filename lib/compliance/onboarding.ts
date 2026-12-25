import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateZatcaCsr, type ZatcaCsrEnvironment } from "./csr";
import { buildInvoiceXml, ZATCA_GENESIS_PIH } from "./xml";
import {
  extractQrFromXml,
  parseX509CertificateDetails,
  signInvoiceXml,
} from "./sign";
import { decodeTlvBytes } from "./tlv";
import { riyadhDate, riyadhTime } from "../business-date";
import { isDemoMode } from "../demo-mode";
import type { FiscalDocument, Party } from "../types";

export const ZATCA_SANDBOX_TEST_VAT = "399999999900003";
export const ZATCA_DEVELOPER_PORTAL_OTP = "123345";

const BASE_URLS: Record<ZatcaCsrEnvironment, string> = {
  "developer-portal":
    "https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal",
  simulation: "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation",
  production: "https://gw-fatoora.zatca.gov.sa/e-invoicing/core",
};

export interface ZatcaCsidBundle {
  requestID: string;
  binarySecurityToken: string;
  secret: string;
  dispositionMessage?: string;
}

export interface ZatcaValidationMessage {
  type?: string;
  code?: string;
  category?: string;
  message: string;
  status?: string;
}

export interface ZatcaComplianceCheckResult {
  profile: string;
  kind: "STANDARD" | "SIMPLIFIED";
  documentType: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE";
  invoiceNumber: string;
  uuid: string;
  httpStatus: number;
  passed: boolean;
  validationStatus: string;
  clearanceStatus: string | null;
  reportingStatus: string | null;
  invoiceHash: string;
  qrBase64: string;
  qrTagCount: number;
  errors: ZatcaValidationMessage[];
  warnings: ZatcaValidationMessage[];
}

export interface StoredZatcaCredentials {
  environment: ZatcaCsrEnvironment;
  vatNumber: string;
  organizationName: string;
  serialNumber: string;
  templateName: string;
  privateKeyPem: string;
  csrPem: string;
  complianceCsid: ZatcaCsidBundle;
  productionCsid?: ZatcaCsidBundle;
  certificateSerial: string;
  certificateIssuedAt: string;
  certificateExpiresAt: string;
  complianceChecks: ZatcaComplianceCheckResult[];
  onboardedAt: string;
}

export interface ZatcaConnectionSummary {
  connected: boolean;
  environment: ZatcaCsrEnvironment | null;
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
  complianceChecks: ZatcaComplianceCheckResult[];
  onboardedAt: string | null;
}

export interface ZatcaLiveSubmissionResult {
  ok: boolean;
  environment: ZatcaCsrEnvironment;
  endpoint:
    | "/compliance/invoices"
    | "/invoices/clearance/single"
    | "/invoices/reporting/single";
  httpStatus: number;
  validationStatus: string;
  clearanceStatus: string | null;
  reportingStatus: string | null;
  invoiceHash: string;
  signedXml: string;
  clearedXml: string | null;
  qrBase64: string;
  qrSource: "ZATCA_CLEARED" | "EGS_PHASE2_SIGNED";
  qrTags: Array<{ tag: number; byteLength: number; preview: string }>;
  errors: ZatcaValidationMessage[];
  warnings: ZatcaValidationMessage[];
  note?: string;
}

function credentialsDir() {
  const base = process.env.FATOORA_ZATCA_STORE_DIR?.trim();
  if (base) return base;
  if (process.env.VERCEL === "1") {
    return join(tmpdir(), "invoicing-zatca");
  }
  return join(process.cwd(), ".data", "zatca");
}

function activeCredentialsPath() {
  return join(credentialsDir(), "active-credentials.json");
}

function envCredentialsPath(environment: ZatcaCsrEnvironment) {
  return join(credentialsDir(), `${environment}-credentials.json`);
}

export function saveStoredZatcaCredentials(creds: StoredZatcaCredentials) {
  const dir = credentialsDir();
  if (!existsSync(/*turbopackIgnore: true*/ dir)) {
    mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true, mode: 0o700 });
  }
  const serialized = JSON.stringify(creds, null, 2);
  writeFileSync(/*turbopackIgnore: true*/ envCredentialsPath(creds.environment), serialized, {
    encoding: "utf8",
    mode: 0o600,
  });
  writeFileSync(/*turbopackIgnore: true*/ activeCredentialsPath(), serialized, {
    encoding: "utf8",
    mode: 0o600,
  });
}

export function loadStoredZatcaCredentials(
  environment?: ZatcaCsrEnvironment,
): StoredZatcaCredentials | null {
  const path = environment
    ? envCredentialsPath(environment)
    : activeCredentialsPath();
  if (!existsSync(/*turbopackIgnore: true*/ path)) return null;
  try {
    const raw = readFileSync(/*turbopackIgnore: true*/ path, "utf8");
    const parsed = JSON.parse(raw) as StoredZatcaCredentials;
    if (
      !parsed?.privateKeyPem ||
      !parsed?.complianceCsid?.binarySecurityToken ||
      !parsed?.complianceCsid?.secret
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getZatcaConnectionSummary(): ZatcaConnectionSummary {
  const creds = loadStoredZatcaCredentials();
  if (!creds) {
    return {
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
    };
  }
  const checks = creds.complianceChecks ?? [];
  return {
    connected: true,
    environment: creds.environment,
    vatNumber: creds.vatNumber,
    organizationName: creds.organizationName,
    serialNumber: creds.serialNumber,
    certificateSerial: creds.certificateSerial,
    certificateIssuedAt: creds.certificateIssuedAt,
    certificateExpiresAt: creds.certificateExpiresAt,
    hasComplianceCsid: Boolean(creds.complianceCsid?.binarySecurityToken),
    hasProductionCsid: Boolean(creds.productionCsid?.binarySecurityToken),
    complianceChecksPassed: checks.filter((c) => c.passed).length,
    complianceChecksTotal: checks.length || 6,
    complianceChecks: checks,
    onboardedAt: creds.onboardedAt,
  };
}

function basicAuthHeader(binarySecurityToken: string, secret: string) {
  return (
    "Basic " +
    Buffer.from(`${binarySecurityToken}:${secret}`, "utf8").toString("base64")
  );
}

async function postZatcaJson(
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Accept-Language": "en",
      "Accept-Version": "V2",
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  return { status: response.status, ok: response.ok, body: json };
}

function extractValidationLists(body: Record<string, unknown>) {
  const vr = (body.validationResults ?? {}) as Record<string, unknown>;
  const errors = Array.isArray(vr.errorMessages)
    ? (vr.errorMessages as ZatcaValidationMessage[])
    : [];
  const warnings = Array.isArray(vr.warningMessages)
    ? (vr.warningMessages as ZatcaValidationMessage[])
    : [];
  const validationStatus =
    typeof vr.status === "string"
      ? vr.status
      : errors.length
        ? "ERROR"
        : "UNKNOWN";
  return { validationStatus, errors, warnings };
}

export function summarizeQrTags(qrBase64: string) {
  try {
    return decodeTlvBytes(qrBase64).map(({ tag, bytes }) => ({
      tag,
      byteLength: bytes.length,
      preview:
        tag <= 7
          ? bytes.toString("utf8")
          : `${bytes.toString("hex").slice(0, 24)}… (${bytes.length}B)`,
    }));
  } catch {
    return [];
  }
}

function buildComplianceSeller(organisation?: Party, useSandboxVat?: boolean): Party {
  const hasOrg =
    organisation?.name?.trim() &&
    organisation.vatNumber &&
    /^3\d{13}3$/.test(organisation.vatNumber) &&
    organisation.address?.street?.trim() &&
    organisation.address?.buildingNumber?.trim() &&
    organisation.address?.district?.trim() &&
    organisation.address?.city?.trim() &&
    organisation.address?.postalCode?.trim();

  if (hasOrg && organisation && !useSandboxVat) {
    const building = /^\d{4}$/.test(organisation.address!.buildingNumber.trim())
      ? organisation.address!.buildingNumber.trim()
      : organisation.address!.buildingNumber.trim().padStart(4, "0").slice(0, 4);
    return {
      ...organisation,
      address: {
        ...organisation.address!,
        buildingNumber: building,
        countryCode: "SA",
      },
    };
  }

  return {
    name: organisation?.name?.trim() || "Maximum Speed Tech Supply LTD",
    nameAr: organisation?.nameAr?.trim() || "شركة تقنية السرعة القصوى المحدودة",
    vatNumber: ZATCA_SANDBOX_TEST_VAT,
    additionalIdType: organisation?.additionalIdType || "CRN",
    additionalId: organisation?.additionalId?.trim() || "1010010000",
    email: organisation?.email?.trim() || "sandbox@example.sa",
    address: {
      street: organisation?.address?.street?.trim() || "Prince Sultan Street",
      buildingNumber:
        organisation?.address?.buildingNumber?.trim() &&
        /^\d{4}$/.test(organisation.address.buildingNumber.trim())
          ? organisation.address.buildingNumber.trim()
          : "2322",
      district: organisation?.address?.district?.trim() || "Al-Murabba",
      city: organisation?.address?.city?.trim() || "Riyadh",
      postalCode:
        organisation?.address?.postalCode?.trim() &&
        /^\d{5}$/.test(organisation.address.postalCode.trim())
          ? organisation.address.postalCode.trim()
          : "23333",
      countryCode: "SA",
    },
  };
}

const COMPLIANCE_SAMPLE_BUYER: Party = {
  name: "Fatoora Compliance Buyer LLC",
  vatNumber: "300000000000003",
  additionalIdType: "CRN",
  additionalId: "1010010001",
  address: {
    street: "Salah Al-Din Al-Ayyubi",
    buildingNumber: "1111",
    district: "Al-Murooj",
    city: "Riyadh",
    postalCode: "12222",
    countryCode: "SA",
  },
};

export interface OnboardingRunInput {
  environment: ZatcaCsrEnvironment;
  otp?: string;
  organisation?: Party;
  /**
   * When true on developer-portal, uses ZATCA's public test VAT (399999999900003)
   * so both /compliance/invoices AND live /invoices/clearance/single +
   * /invoices/reporting/single succeed without needing a real ZATCA account.
   */
  useSandboxTestVat?: boolean;
  businessCategory?: string;
}

export interface OnboardingRunResult {
  ok: boolean;
  environment: ZatcaCsrEnvironment;
  vatNumber: string;
  organizationName: string;
  serialNumber: string;
  templateName: string;
  complianceRequestId: string;
  productionRequestId: string | null;
  certificateSerial: string;
  certificateIssuedAt: string;
  certificateExpiresAt: string;
  complianceChecks: ZatcaComplianceCheckResult[];
  allComplianceChecksPassed: boolean;
  summary: ZatcaConnectionSummary;
  /** Safe metadata for updating egs_state in SQLite */
  egsRecord: {
    csidRequestId: string;
    certificatePem: string;
    secretHash: string;
    privateKeyPath: string;
    certificateExpiresAt: string | null;
    certificateIssuedAt: string | null;
    certificateSerial: string | null;
    qualificationStatus: string;
    csidStatus: string;
  };
}

/**
 * Executes the full official ZATCA Phase 2 onboarding sequence:
 * 1) Generate secp256k1 keypair & ZATCA PKCS#10 CSR
 * 2) Exchange CSR + OTP for Compliance CSID (POST /compliance)
 * 3) Sign & validate all 6 required compliance document types (POST /compliance/invoices)
 * 4) Exchange Compliance Request ID for Production CSID (POST /production/csids)
 */
export async function runZatcaOnboarding(
  input: OnboardingRunInput,
): Promise<OnboardingRunResult> {
  const environment = input.environment;
  const baseUrl = BASE_URLS[environment];
  const otp =
    input.otp?.trim() ||
    (environment === "developer-portal" ? ZATCA_DEVELOPER_PORTAL_OTP : "");

  if (!otp) {
    throw new Error(
      `A 6-digit FATOORA portal OTP is required for ${environment} onboarding.`,
    );
  }

  const useSandboxVat =
    environment === "developer-portal" && Boolean(input.useSandboxTestVat);
  const seller = buildComplianceSeller(input.organisation, useSandboxVat);
  const vatNumber = seller.vatNumber!;

  if (
    environment !== "developer-portal" &&
    (!input.organisation?.name?.trim() ||
      !input.organisation?.vatNumber ||
      !/^3\d{13}3$/.test(input.organisation.vatNumber))
  ) {
    throw new Error(
      "Complete your company details (legal name, 15-digit VAT number, and Saudi address) before onboarding to simulation or production.",
    );
  }

  // Step 1: Generate secp256k1 keypair + CSR
  const csr = generateZatcaCsr({
    environment,
    commonName: `EGS-${vatNumber.slice(-6)}-${vatNumber}`,
    organizationName: seller.name,
    organizationUnitName:
      vatNumber[10] === "1"
        ? vatNumber.slice(0, 10)
        : seller.address?.city || "Headquarters",
    vatNumber,
    invoiceType: "1100",
    locationAddress: seller.address?.city || "Riyadh",
    businessCategory: input.businessCategory?.trim() || "Technology Services",
  });

  // Step 2: Request Compliance CSID
  const compRes = await postZatcaJson(
    `${baseUrl}/compliance`,
    { OTP: otp },
    { csr: csr.csrBase64 },
  );

  if (
    !compRes.ok ||
    typeof compRes.body.binarySecurityToken !== "string" ||
    typeof compRes.body.secret !== "string"
  ) {
    const detail =
      typeof compRes.body.message === "string"
        ? compRes.body.message
        : JSON.stringify(compRes.body);
    throw new Error(
      `ZATCA /compliance failed (HTTP ${compRes.status}): ${detail}`,
    );
  }

  const complianceCsid: ZatcaCsidBundle = {
    requestID: String(compRes.body.requestID ?? ""),
    binarySecurityToken: compRes.body.binarySecurityToken,
    secret: compRes.body.secret,
    dispositionMessage:
      typeof compRes.body.dispositionMessage === "string"
        ? compRes.body.dispositionMessage
        : undefined,
  };

  // Step 3: Submit all 6 required ZATCA compliance check documents
  const compAuth = basicAuthHeader(
    complianceCsid.binarySecurityToken,
    complianceCsid.secret,
  );
  const now = new Date();
  const issueDate = riyadhDate(now);
  const issueTime = riyadhTime(now);

  const profiles: Array<{
    profile: string;
    kind: "STANDARD" | "SIMPLIFIED";
    documentType: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE";
  }> = [
    { profile: "Standard Tax Invoice (388)", kind: "STANDARD", documentType: "INVOICE" },
    { profile: "Standard Credit Note (381)", kind: "STANDARD", documentType: "CREDIT_NOTE" },
    { profile: "Standard Debit Note (383)", kind: "STANDARD", documentType: "DEBIT_NOTE" },
    { profile: "Simplified Tax Invoice (388)", kind: "SIMPLIFIED", documentType: "INVOICE" },
    { profile: "Simplified Credit Note (381)", kind: "SIMPLIFIED", documentType: "CREDIT_NOTE" },
    { profile: "Simplified Debit Note (383)", kind: "SIMPLIFIED", documentType: "DEBIT_NOTE" },
  ];

  const complianceChecks: ZatcaComplianceCheckResult[] = [];
  let prevHash = ZATCA_GENESIS_PIH;

  for (let i = 0; i < profiles.length; i++) {
    const p = profiles[i];
    const counter = i + 1;
    const isNote = p.documentType !== "INVOICE";
    const invoiceNumber = `COMP-${issueDate.replace(/-/g, "")}-${String(counter).padStart(3, "0")}`;
    const uuid = randomUUID();

    const sampleDoc: FiscalDocument = {
      id: `comp_${counter}`,
      number: invoiceNumber,
      uuid,
      kind: p.kind,
      documentType: p.documentType,
      status: "VALIDATED",
      seller,
      customer:
        p.kind === "STANDARD"
          ? COMPLIANCE_SAMPLE_BUYER
          : { name: "Walk-in Customer" },
      issueDate,
      issueTime,
      supplyDate: isNote ? undefined : issueDate,
      currency: "SAR",
      taxCurrency: "SAR",
      paymentMeans: "10",
      originalInvoiceNumber: isNote
        ? `COMP-${issueDate.replace(/-/g, "")}-001`
        : undefined,
      adjustmentReason: isNote ? "Compliance test adjustment" : undefined,
      counter,
      previousHash: prevHash,
      complianceVersion: "ZATCA-PHASE2-V2",
      lines: [
        {
          id: "1",
          description: "Standard professional service",
          quantity: 1,
          unitCode: "PCE",
          unitPrice: 100,
          discount: 0,
          vatCategory: "S",
          vatRate: 15,
        },
      ],
    };

    const unsignedXml = buildInvoiceXml(sampleDoc);
    const signed = signInvoiceXml(unsignedXml, {
      certificate: complianceCsid.binarySecurityToken,
      privateKeyPem: csr.privateKeyPem,
    });

    const checkRes = await postZatcaJson(
      `${baseUrl}/compliance/invoices`,
      { Authorization: compAuth },
      {
        invoiceHash: signed.xmlHash,
        uuid,
        invoice: Buffer.from(signed.signedXml, "utf8").toString("base64"),
      },
    );

    const { validationStatus, errors, warnings } = extractValidationLists(
      checkRes.body,
    );
    const clearanceStatus =
      typeof checkRes.body.clearanceStatus === "string"
        ? checkRes.body.clearanceStatus
        : null;
    const reportingStatus =
      typeof checkRes.body.reportingStatus === "string"
        ? checkRes.body.reportingStatus
        : null;
    const passed =
      checkRes.ok &&
      validationStatus !== "ERROR" &&
      errors.length === 0 &&
      (p.kind === "STANDARD"
        ? clearanceStatus === "CLEARED"
        : reportingStatus === "REPORTED");

    complianceChecks.push({
      profile: p.profile,
      kind: p.kind,
      documentType: p.documentType,
      invoiceNumber,
      uuid,
      httpStatus: checkRes.status,
      passed,
      validationStatus,
      clearanceStatus,
      reportingStatus,
      invoiceHash: signed.xmlHash,
      qrBase64: signed.qrBase64,
      qrTagCount: decodeTlvBytes(signed.qrBase64).length,
      errors,
      warnings,
    });

    prevHash = signed.xmlHash;
  }

  const allComplianceChecksPassed = complianceChecks.every((c) => c.passed);

  // Step 4: Request Production CSID if all compliance checks passed
  let productionCsid: ZatcaCsidBundle | undefined;
  if (allComplianceChecksPassed) {
    const prodRes = await postZatcaJson(
      `${baseUrl}/production/csids`,
      { Authorization: compAuth },
      { compliance_request_id: complianceCsid.requestID },
    );

    if (
      prodRes.ok &&
      typeof prodRes.body.binarySecurityToken === "string" &&
      typeof prodRes.body.secret === "string"
    ) {
      productionCsid = {
        requestID: String(prodRes.body.requestID ?? ""),
        binarySecurityToken: prodRes.body.binarySecurityToken,
        secret: prodRes.body.secret,
        dispositionMessage:
          typeof prodRes.body.dispositionMessage === "string"
            ? prodRes.body.dispositionMessage
            : undefined,
      };
    }
  }

  const activeCert = parseX509CertificateDetails(
    (productionCsid ?? complianceCsid).binarySecurityToken,
  );
  const onboardedAt = new Date().toISOString();

  const stored: StoredZatcaCredentials = {
    environment,
    vatNumber,
    organizationName: seller.name,
    serialNumber: csr.serialNumber,
    templateName: csr.templateName,
    privateKeyPem: csr.privateKeyPem,
    csrPem: csr.csrPem,
    complianceCsid,
    productionCsid,
    certificateSerial: activeCert.serialNumberDecimal,
    certificateIssuedAt: new Date(activeCert.validFrom).toISOString(),
    certificateExpiresAt: new Date(activeCert.validTo).toISOString(),
    complianceChecks,
    onboardedAt,
  };

  saveStoredZatcaCredentials(stored);

  const activeSecret = (productionCsid ?? complianceCsid).secret;
  const egsRecord = {
    csidRequestId: (productionCsid ?? complianceCsid).requestID,
    certificatePem: activeCert.certPem,
    secretHash: createHash("sha256").update(activeSecret, "utf8").digest("hex"),
    privateKeyPath: envCredentialsPath(environment),
    certificateExpiresAt: stored.certificateExpiresAt,
    certificateIssuedAt: stored.certificateIssuedAt,
    certificateSerial: stored.certificateSerial,
    qualificationStatus: allComplianceChecksPassed ? "COMPLETED" : "IN_PROGRESS",
    csidStatus: productionCsid
      ? environment === "production"
        ? "PRODUCTION"
        : "SANDBOX_CONNECTED"
      : "COMPLIANCE",
  };

  return {
    ok: allComplianceChecksPassed && Boolean(productionCsid),
    environment,
    vatNumber,
    organizationName: seller.name,
    serialNumber: csr.serialNumber,
    templateName: csr.templateName,
    complianceRequestId: complianceCsid.requestID,
    productionRequestId: productionCsid?.requestID ?? null,
    certificateSerial: stored.certificateSerial,
    certificateIssuedAt: stored.certificateIssuedAt,
    certificateExpiresAt: stored.certificateExpiresAt,
    complianceChecks,
    allComplianceChecksPassed,
    summary: getZatcaConnectionSummary(),
    egsRecord,
  };
}

/**
 * Returns active EGS credentials. In public demo mode, if a cold serverless
 * function instance does not yet have cached Developer Portal credentials in
 * /tmp, automatically provisions a fresh Developer Portal CSID pair so live
 * testing works reliably across separate serverless instances.
 */
export async function ensureZatcaCredentialsForSubmission(
  organisation?: Party,
  options?: { useSandboxTestVat?: boolean },
): Promise<StoredZatcaCredentials> {
  const wantSandboxVat = options?.useSandboxTestVat ?? false;
  const targetVat = wantSandboxVat
    ? ZATCA_SANDBOX_TEST_VAT
    : organisation?.vatNumber?.trim();
  const existing = loadStoredZatcaCredentials();
  if (
    existing &&
    (!targetVat ||
      existing.environment !== "developer-portal" ||
      existing.vatNumber === targetVat)
  ) {
    return existing;
  }
  if (!isDemoMode()) {
    if (existing) return existing;
    throw new Error(
      "ZATCA EGS is not connected yet. Complete device onboarding on the ZATCA Phase 2 page first.",
    );
  }
  await runZatcaOnboarding({
    environment: "developer-portal",
    useSandboxTestVat: wantSandboxVat,
    organisation,
  });
  const provisioned = loadStoredZatcaCredentials("developer-portal");
  if (!provisioned) {
    throw new Error("Could not provision ZATCA Developer Portal sandbox CSID.");
  }
  return provisioned;
}

/**
 * Signs a fiscal document with the onboarded EGS key & certificate and submits
 * it live to ZATCA (Clearance for Standard, Reporting for Simplified, or
 * /compliance/invoices on developer-portal when using a non-sandbox VAT).
 */
export async function signAndSubmitDocumentToZatca(
  document: FiscalDocument,
  options?: { credentials?: StoredZatcaCredentials },
): Promise<ZatcaLiveSubmissionResult> {
  const creds =
    options?.credentials ??
    (await ensureZatcaCredentialsForSubmission(document.seller));

  const baseUrl = BASE_URLS[creds.environment];

  // On developer-portal, /production/csids returns a shared static demo cert
  // bound to VAT 399999999900003 whose private key is not tied to our CSR.
  // So we always sign with complianceCsid on developer-portal, and only call
  // /invoices/{clearance,reporting}/single when the document's seller VAT matches
  // the developer-portal demo cert VAT (otherwise /compliance/invoices validates
  // the exact company VAT with full XSD + EN16931 + BR-KSA + XAdES + QR rules).
  const isDevPortal = creds.environment === "developer-portal";
  const canCallLiveSingleEndpoint =
    Boolean(creds.productionCsid) &&
    (!isDevPortal || document.seller.vatNumber === ZATCA_SANDBOX_TEST_VAT);

  const signingCert = isDevPortal
    ? creds.complianceCsid.binarySecurityToken
    : (creds.productionCsid ?? creds.complianceCsid).binarySecurityToken;

  const unsignedXml = buildInvoiceXml(document);
  const signed = signInvoiceXml(unsignedXml, {
    certificate: signingCert,
    privateKeyPem: creds.privateKeyPem,
  });

  let endpoint: ZatcaLiveSubmissionResult["endpoint"];
  let authBundle: ZatcaCsidBundle;
  const extraHeaders: Record<string, string> = {};

  if (canCallLiveSingleEndpoint && creds.productionCsid) {
    endpoint =
      document.kind === "STANDARD"
        ? "/invoices/clearance/single"
        : "/invoices/reporting/single";
    authBundle = creds.productionCsid;
    extraHeaders["Clearance-Status"] = document.kind === "STANDARD" ? "1" : "0";
  } else {
    endpoint = "/compliance/invoices";
    authBundle = creds.complianceCsid;
  }

  const res = await postZatcaJson(
    `${baseUrl}${endpoint}`,
    {
      Authorization: basicAuthHeader(
        authBundle.binarySecurityToken,
        authBundle.secret,
      ),
      ...extraHeaders,
    },
    {
      invoiceHash: signed.xmlHash,
      uuid: document.uuid!,
      invoice: Buffer.from(signed.signedXml, "utf8").toString("base64"),
    },
  );

  const { validationStatus, errors, warnings } = extractValidationLists(
    res.body,
  );
  const clearanceStatus =
    typeof res.body.clearanceStatus === "string"
      ? res.body.clearanceStatus
      : null;
  const reportingStatus =
    typeof res.body.reportingStatus === "string"
      ? res.body.reportingStatus
      : null;

  let clearedXml: string | null = null;
  let qrBase64 = signed.qrBase64;
  let qrSource: ZatcaLiveSubmissionResult["qrSource"] = "EGS_PHASE2_SIGNED";

  if (typeof res.body.clearedInvoice === "string" && res.body.clearedInvoice) {
    clearedXml = Buffer.from(res.body.clearedInvoice, "base64").toString(
      "utf8",
    );
    const clearedQr = extractQrFromXml(clearedXml);
    if (clearedQr) {
      qrBase64 = clearedQr;
      qrSource = "ZATCA_CLEARED";
    }
  }

  const accepted =
    res.ok &&
    validationStatus !== "ERROR" &&
    errors.length === 0 &&
    (document.kind === "STANDARD"
      ? clearanceStatus === "CLEARED"
      : reportingStatus === "REPORTED");

  const note =
    isDevPortal && endpoint === "/compliance/invoices"
      ? "Validated live on ZATCA Developer Portal (/compliance/invoices) with your company VAT. Switch to ZATCA test VAT 399999999900003 or onboard to Simulation/Production to test /invoices/clearance/single directly."
      : undefined;

  return {
    ok: accepted,
    environment: creds.environment,
    endpoint,
    httpStatus: res.status,
    validationStatus,
    clearanceStatus,
    reportingStatus,
    invoiceHash: signed.xmlHash,
    signedXml: signed.signedXml,
    clearedXml,
    qrBase64,
    qrSource,
    qrTags: summarizeQrTags(qrBase64),
    errors,
    warnings,
    note,
  };
}
