import "server-only";
import type Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import { openWorkspaceDatabase } from "./database-connection";
import { documentTotals } from "./calculations";
import { organisation as defaultOrganisation } from "./data";
import { buildInvoiceXml, ZATCA_GENESIS_PIH } from "./compliance/xml";
import { sha256Base64, sha256Hex } from "./compliance/hash";
import { buildPhase1Qr } from "./compliance/tlv";
import { signInvoiceXml } from "./compliance/sign";
import {
  loadStoredZatcaCredentials,
  type ZatcaLiveSubmissionResult,
} from "./compliance/onboarding";
import { validateFiscalDocument } from "./compliance/validator";
import { invoiceReadySchema, quotationReadySchema } from "./schemas";
import { DomainError } from "./domain-error";
import { isCollectableInvoiceStatus } from "./invoice-payment-eligibility";
import { addCalendarDays, riyadhDate, riyadhTime } from "./business-date";
import { isDemoMode } from "./demo-mode";
import type {
  AuditRecord,
  CatalogItem,
  CatalogItemInput,
  CustomerInput,
  CustomerRecord,
  EgsState,
  InvoiceInput,
  InvoiceRecord,
  PaymentRecord,
  QuotationInput,
  QuotationRecord,
  SubmissionOutboxAttemptEvidence,
  SubmissionOutboxClaimInput,
  SubmissionOutboxEnqueueInput,
  SubmissionOutboxListFilters,
  SubmissionOutboxPayload,
  SubmissionOutboxRecord,
  SubmissionOutboxRequestEvidence,
  SubmissionOutboxResponseEvidence,
  SubmissionOutboxRetryOptions,
  SubmissionOutboxStatus,
} from "./product-types";
import type { DocumentKind, DocumentStatus, FiscalDocument, LineItem, Party } from "./types";

const globalDb = globalThis as unknown as { invoicingDb?: Database.Database };
let localDb: Database.Database | undefined;

const schemaSql = `
  CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_ar TEXT,
    email TEXT,
    phone TEXT,
    vat_number TEXT,
    additional_id_type TEXT,
    additional_id TEXT,
    address_json TEXT,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS catalog_items (
    id TEXT PRIMARY KEY,
    sku TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    unit_code TEXT NOT NULL,
    unit_price TEXT NOT NULL,
    vat_category TEXT NOT NULL,
    vat_rate TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS quotations (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    customer_id TEXT REFERENCES customers(id),
    issue_date TEXT NOT NULL,
    expiry_date TEXT NOT NULL,
    tax_enabled INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'SAR',
    lines_json TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    terms TEXT NOT NULL DEFAULT '',
    subtotal TEXT NOT NULL,
    vat_total TEXT NOT NULL,
    total TEXT NOT NULL,
    converted_invoice_id TEXT REFERENCES invoices(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    customer_id TEXT REFERENCES customers(id),
    kind TEXT NOT NULL,
    document_type TEXT NOT NULL,
    status TEXT NOT NULL,
    payment_status TEXT NOT NULL DEFAULT 'UNPAID',
    issue_date TEXT NOT NULL,
    supply_date TEXT,
    due_date TEXT,
    currency TEXT NOT NULL DEFAULT 'SAR',
    lines_json TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    payment_terms TEXT NOT NULL DEFAULT '',
    subtotal TEXT NOT NULL,
    vat_total TEXT NOT NULL,
    total TEXT NOT NULL,
    paid_amount TEXT NOT NULL DEFAULT '0',
    bad_debt_amount TEXT NOT NULL DEFAULT '0',
    bad_debt_at TEXT,
    quotation_id TEXT REFERENCES quotations(id) ON DELETE RESTRICT,
    zatca_uuid TEXT,
    counter_value INTEGER,
    previous_hash TEXT,
    xml_hash TEXT,
    archived_xml TEXT,
    immutable_at TEXT,
    customer_snapshot_json TEXT,
    seller_snapshot_json TEXT,
    original_invoice_id TEXT REFERENCES invoices(id) ON DELETE RESTRICT,
    original_invoice_number TEXT,
    adjustment_reason TEXT,
    qr_base64 TEXT,
    reporting_deadline TEXT,
    official_invoice_hash TEXT,
    signed_xml TEXT,
    official_artifact_at TEXT,
    zatca_request_id TEXT,
    zatca_response_json TEXT,
    cleared_invoice TEXT,
    zatca_response_at TEXT,
    submission_last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices(id),
    amount TEXT NOT NULL,
    method TEXT NOT NULL,
    reference TEXT NOT NULL,
    paid_at TEXT NOT NULL,
    reversal_of TEXT,
    reversal_reason TEXT,
    idempotency_key TEXT,
    request_hash TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    aggregate_type TEXT NOT NULL,
    aggregate_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    object_hash TEXT NOT NULL,
    metadata_json TEXT NOT NULL,
    occurred_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS egs_state (
    id TEXT PRIMARY KEY,
    environment TEXT NOT NULL,
    qualification_status TEXT NOT NULL,
    last_counter INTEGER NOT NULL,
    last_invoice_hash TEXT NOT NULL,
    csid_status TEXT NOT NULL,
    certificate_expires_at TEXT,
    certificate_pem TEXT,
    secret_hash TEXT,
    csid_request_id TEXT,
    onboarding_completed_at TEXT,
    private_key_path TEXT,
    certificate_issued_at TEXT,
    certificate_serial TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS submission_outbox (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices(id),
    operation TEXT NOT NULL,
    status TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    request_json TEXT,
    response_json TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 8,
    next_attempt_at TEXT,
    last_attempt_at TEXT,
    last_error TEXT,
    idempotency_key TEXT NOT NULL UNIQUE,
    locked_at TEXT,
    locked_by TEXT,
    lock_expires_at TEXT,
    completed_at TEXT,
    status_changed_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS document_sequences (
    sequence_key TEXT PRIMARY KEY,
    next_value INTEGER NOT NULL CHECK(next_value > 0)
  );
  CREATE TABLE IF NOT EXISTS workspace_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS unique_immutable_counter
    ON invoices(counter_value) WHERE immutable_at IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS payment_retry_unique
    ON payments(idempotency_key) WHERE idempotency_key IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS payment_reversal_unique
    ON payments(reversal_of) WHERE reversal_of IS NOT NULL;
  CREATE INDEX IF NOT EXISTS submission_outbox_due
    ON submission_outbox(status, next_attempt_at, created_at);
  CREATE INDEX IF NOT EXISTS submission_outbox_invoice
    ON submission_outbox(invoice_id, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS submission_outbox_invoice_operation
    ON submission_outbox(invoice_id, operation);
  CREATE INDEX IF NOT EXISTS submission_outbox_expired_locks
    ON submission_outbox(status, lock_expires_at);
`;

const triggersSql = `
  CREATE TRIGGER IF NOT EXISTS audit_events_no_update
    BEFORE UPDATE ON audit_events
    BEGIN SELECT RAISE(ABORT, 'Audit events are append-only'); END;
  CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
    BEFORE DELETE ON audit_events
    BEGIN SELECT RAISE(ABORT, 'Audit events are append-only'); END;
  DROP TRIGGER IF EXISTS immutable_invoice_fiscal_fields;
  CREATE TRIGGER immutable_invoice_fiscal_fields
    BEFORE UPDATE ON invoices
    WHEN OLD.immutable_at IS NOT NULL AND (
      NEW.id IS NOT OLD.id OR NEW.number IS NOT OLD.number OR
      NEW.customer_id IS NOT OLD.customer_id OR NEW.kind IS NOT OLD.kind OR
      NEW.document_type IS NOT OLD.document_type OR
      NEW.issue_date IS NOT OLD.issue_date OR NEW.supply_date IS NOT OLD.supply_date OR
      NEW.due_date IS NOT OLD.due_date OR NEW.currency IS NOT OLD.currency OR
      NEW.lines_json IS NOT OLD.lines_json OR NEW.notes IS NOT OLD.notes OR
      NEW.payment_terms IS NOT OLD.payment_terms OR NEW.subtotal IS NOT OLD.subtotal OR
      NEW.vat_total IS NOT OLD.vat_total OR NEW.total IS NOT OLD.total OR
      NEW.quotation_id IS NOT OLD.quotation_id OR NEW.zatca_uuid IS NOT OLD.zatca_uuid OR
      NEW.counter_value IS NOT OLD.counter_value OR NEW.previous_hash IS NOT OLD.previous_hash OR
      NEW.xml_hash IS NOT OLD.xml_hash OR NEW.archived_xml IS NOT OLD.archived_xml OR
      NEW.immutable_at IS NOT OLD.immutable_at OR NEW.customer_snapshot_json IS NOT OLD.customer_snapshot_json OR
      NEW.seller_snapshot_json IS NOT OLD.seller_snapshot_json OR NEW.original_invoice_id IS NOT OLD.original_invoice_id OR
      NEW.original_invoice_number IS NOT OLD.original_invoice_number OR NEW.adjustment_reason IS NOT OLD.adjustment_reason OR
      NEW.qr_base64 IS NOT OLD.qr_base64 OR NEW.reporting_deadline IS NOT OLD.reporting_deadline OR
      NEW.created_at IS NOT OLD.created_at
    )
    BEGIN SELECT RAISE(ABORT, 'Issued fiscal fields are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS immutable_invoice_no_delete
    BEFORE DELETE ON invoices
    WHEN OLD.immutable_at IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'Issued invoices cannot be deleted'); END;
  DROP TRIGGER IF EXISTS immutable_invoice_workflow_status;
  CREATE TRIGGER immutable_invoice_workflow_status
    BEFORE UPDATE ON invoices
    WHEN OLD.immutable_at IS NOT NULL AND NEW.status IS NOT OLD.status AND NOT (
      (OLD.kind='STANDARD' AND OLD.status='VALIDATED' AND NEW.status='CLEARANCE_PENDING') OR
      (OLD.kind='SIMPLIFIED' AND OLD.status IN ('VALIDATED','ISSUED') AND NEW.status='REPORTING_PENDING') OR
      (OLD.status='CLEARANCE_PENDING' AND NEW.status IN ('CLEARED','REJECTED')) OR
      (OLD.status='REPORTING_PENDING' AND NEW.status IN ('REPORTED','REJECTED'))
    )
    BEGIN SELECT RAISE(ABORT, 'Invalid immutable invoice workflow transition'); END;
  DROP TRIGGER IF EXISTS official_invoice_artifacts_no_overwrite;
  CREATE TRIGGER official_invoice_artifacts_no_overwrite
    BEFORE UPDATE ON invoices
    WHEN
      (OLD.official_invoice_hash IS NOT NULL AND NEW.official_invoice_hash IS NOT OLD.official_invoice_hash) OR
      (OLD.signed_xml IS NOT NULL AND NEW.signed_xml IS NOT OLD.signed_xml) OR
      (OLD.official_artifact_at IS NOT NULL AND NEW.official_artifact_at IS NOT OLD.official_artifact_at) OR
      (OLD.zatca_request_id IS NOT NULL AND NEW.zatca_request_id IS NOT OLD.zatca_request_id) OR
      (OLD.zatca_response_json IS NOT NULL AND NEW.zatca_response_json IS NOT OLD.zatca_response_json) OR
      (OLD.cleared_invoice IS NOT NULL AND NEW.cleared_invoice IS NOT OLD.cleared_invoice) OR
      (OLD.zatca_response_at IS NOT NULL AND NEW.zatca_response_at IS NOT OLD.zatca_response_at)
    BEGIN SELECT RAISE(ABORT, 'Official invoice artifacts cannot be overwritten'); END;
`;

function getDatabase() {
  const cached = globalDb.invoicingDb ?? localDb;
  if (cached) return cached;

  const { connection, remote } = openWorkspaceDatabase();
  localDb = connection;
  if (process.env.NODE_ENV !== "production") globalDb.invoicingDb = connection;

  try {
    connection.pragma("foreign_keys = ON");
    if (!remote) {
      connection.pragma("busy_timeout = 60000");
      const journalMode = String(
        connection.pragma("journal_mode", { simple: true }),
      ).toLowerCase();
      if (journalMode !== "wal") connection.pragma("journal_mode = WAL");
    }
    connection.exec(schemaSql);
    connection.exec(triggersSql);
    initializeWorkspace(connection);
    assertArchiveChainState(connection);
    return connection;
  } catch (error) {
    if (globalDb.invoicingDb === connection) delete globalDb.invoicingDb;
    localDb = undefined;
    connection.close();
    throw error;
  }
}

const db = new Proxy({} as Database.Database, {
  get(_target, property) {
    const connection = getDatabase();
    const value = Reflect.get(connection, property, connection) as unknown;
    return typeof value === "function" ? value.bind(connection) : value;
  },
});

const now = () => new Date().toISOString();
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const parse = <T>(value: string | null): T | undefined =>
  value ? (JSON.parse(value) as T) : undefined;
const clean = (value?: string) => {
  const text = value?.trim();
  return text ? text : undefined;
};

const unconfiguredOrganisation: Party = {
  name: "",
  nameAr: "",
  vatNumber: "",
  additionalIdType: "CRN",
  additionalId: "",
  email: "",
  address: {
    street: "",
    buildingNumber: "",
    district: "",
    city: "",
    postalCode: "",
    countryCode: "SA",
  },
};

function currentOrganisation(): Party {
  const row = db
    .prepare("SELECT value FROM workspace_metadata WHERE key='seller_profile'")
    .get() as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as Party) : unconfiguredOrganisation;
}

function hasConfiguredOrganisation() {
  return Boolean(
    db
      .prepare("SELECT 1 FROM workspace_metadata WHERE key='seller_profile'")
      .get(),
  );
}

function audit(
  eventType: string,
  aggregateType: string,
  aggregateId: string,
  payload: unknown,
  metadata: Record<string, unknown> = {},
) {
  db.prepare("INSERT INTO audit_events VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    randomUUID(),
    eventType,
    aggregateType,
    aggregateId,
    "sandbox-user",
    hash(payload),
    JSON.stringify(metadata),
    now(),
  );
}

function nextNumber(table: "quotations" | "invoices", prefix: string) {
  const year = new Date().getFullYear();
  const sequenceKey = `${table}:${year}`;
  const maximum = Number(
    (
      db
        .prepare(
          `SELECT COALESCE(MAX(CAST(substr(number, instr(number, '${year}-') + 5) AS INTEGER)), 0) maximum FROM ${table} WHERE number LIKE ?`,
        )
        .get(`%-${year}-%`) as { maximum: number }
    ).maximum,
  );
  db.prepare(
    "INSERT OR IGNORE INTO document_sequences (sequence_key, next_value) VALUES (?, ?)",
  ).run(sequenceKey, maximum + 1);
  const allocated = db
    .prepare(
      "UPDATE document_sequences SET next_value = next_value + 1 WHERE sequence_key = ? RETURNING next_value - 1 value",
    )
    .get(sequenceKey) as { value: number };
  return `${prefix}-${year}-${String(allocated.value).padStart(4, "0")}`;
}

function initializeWorkspace(connection: Database.Database) {
  const marker = connection
    .prepare("SELECT value FROM workspace_metadata WHERE key='demo_seed_v1'")
    .get() as { value: string } | undefined;
  if (marker) return;

  const existing = (
    connection
      .prepare("SELECT COUNT(*) count FROM customers")
      .get() as { count: number }
  ).count;

  if (existing > 0) {
    connection
      .prepare(
        "INSERT INTO workspace_metadata (key,value,updated_at) VALUES ('demo_seed_v1','existing',?)",
      )
      .run(now());
    return;
  }

  const shouldSeed =
    process.env.FATOORA_DEMO_SEED === "true" ||
    (process.env.FATOORA_DEMO_SEED !== "false" &&
      (process.env.NODE_ENV === "test" || isDemoMode()));

  if (!shouldSeed) {
    const stamp = now();
    connection.transaction(() => {
      connection
        .prepare(
          `INSERT OR IGNORE INTO egs_state (
            id, environment, qualification_status, last_counter,
            last_invoice_hash, csid_status, certificate_expires_at, updated_at
          ) VALUES ('egs_demo', 'SANDBOX', 'NOT_STARTED', 0, ?, 'NOT_CONNECTED', NULL, ?)`,
        )
        .run(sha256Base64("0"), stamp);
      connection
        .prepare(
          "INSERT INTO workspace_metadata (key,value,updated_at) VALUES ('demo_seed_v1','empty',?)",
        )
        .run(stamp);
    }).immediate();
    return;
  }

  seedDemoWorkspace(connection);
}

function seedDemoWorkspace(connection: Database.Database) {
  connection
    .transaction(() => {
      const stamp = now();
      const today = riyadhDate();
      const inFourteen = addCalendarDays(today, 14);
      const inThirty = addCalendarDays(today, 30);

      const customerRows = [
        [
          "cus_souq",
          "Souq Online LLC",
          "شركة سوق أونلاين",
          "accounts@souqonline.sa",
          "+966 50 123 4567",
          "310987654300003",
          "CRN",
          "1010468291",
          {
            street: "Tahlia Street",
            buildingNumber: "8124",
            district: "Al Sulimaniyah",
            city: "Riyadh",
            postalCode: "12223",
            countryCode: "SA",
          },
        ],
        [
          "cus_safa",
          "Al Safa Industrial Group",
          "مجموعة الصفا الصناعية",
          "finance@alsafa.com",
          "+966 55 234 5678",
          "310456789100003",
          "CRN",
          "4030185621",
          {
            street: "Industrial City Road",
            buildingNumber: "1450",
            district: "Second Industrial",
            city: "Dammam",
            postalCode: "34334",
            countryCode: "SA",
          },
        ],
        [
          "cus_masar",
          "Masar Atelier",
          "مشغل مسار",
          "hello@masar.sa",
          "+966 54 987 6543",
          null,
          null,
          null,
          {
            street: "Prince Sultan Road",
            buildingNumber: "5310",
            district: "Al Zahra",
            city: "Jeddah",
            postalCode: "23425",
            countryCode: "SA",
          },
        ],
      ] as const;

      const insertCustomer = connection.prepare(
        `INSERT INTO customers (
          id, name, name_ar, email, phone, vat_number, additional_id_type,
          additional_id, address_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
      );
      for (const row of customerRows) {
        insertCustomer.run(
          row[0],
          row[1],
          row[2],
          row[3],
          row[4],
          row[5],
          row[6],
          row[7],
          JSON.stringify(row[8]),
          stamp,
          stamp,
        );
      }

      const items: Array<
        [string, string, string, string, string, string, string, string]
      > = [
        [
          "itm_impl",
          "SRV-001",
          "Commerce platform implementation",
          "Full platform setup, ZATCA Phase 2 integration, and launch",
          "PCE",
          "16000",
          "S",
          "15",
        ],
        [
          "itm_consult",
          "SRV-002",
          "Operations consulting",
          "Advisory and process implementation billed by the hour",
          "HUR",
          "700",
          "S",
          "15",
        ],
        [
          "itm_retainer",
          "SRV-003",
          "Monthly service retainer",
          "Ongoing engineering support and compliance maintenance",
          "MON",
          "4800",
          "S",
          "15",
        ],
      ];
      const insertItem = connection.prepare(
        "INSERT INTO catalog_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
      );
      for (const item of items) insertItem.run(...item, stamp, stamp);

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
      const year = today.slice(0, 4);
      connection
        .prepare(
          `INSERT INTO quotations (
            id, number, customer_id, issue_date, expiry_date, tax_enabled, status,
            currency, lines_json, notes, terms, subtotal, vat_total, total,
            converted_invoice_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, 'SENT', 'SAR', ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        )
        .run(
          "quo_0001",
          `QUO-${year}-0001`,
          "cus_safa",
          today,
          inFourteen,
          JSON.stringify(quoteLines),
          "Includes discovery workshops and UBL 2.1 validation checklist.",
          "Valid for 14 days.\n50% advance, 50% on delivery.",
          String(qt.taxable),
          String(qt.vat),
          String(qt.total),
          stamp,
          stamp,
        );

      const invoiceLines: LineItem[] = [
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
      const it = documentTotals({ lines: invoiceLines });
      connection
        .prepare(
          `INSERT INTO invoices (
            id, number, customer_id, kind, document_type, status, payment_status,
            issue_date, supply_date, due_date, currency, lines_json, notes,
            payment_terms, subtotal, vat_total, total, paid_amount, quotation_id,
            customer_snapshot_json, seller_snapshot_json, created_at, updated_at
          ) VALUES (?, ?, ?, 'STANDARD', 'INVOICE', 'DRAFT', 'UNPAID', ?, ?, ?, 'SAR', ?, ?, ?, ?, ?, ?, '0', NULL, ?, ?, ?, ?)`,
        )
        .run(
          "inv_0001",
          `INV-${year}-0001`,
          "cus_souq",
          today,
          today,
          inThirty,
          JSON.stringify(invoiceLines),
          "Sandbox draft ready to issue or submit to ZATCA Developer Portal.",
          "Payment due in 30 days.",
          String(it.taxable),
          String(it.vat),
          String(it.total),
          JSON.stringify({
            name: customerRows[0][1],
            nameAr: customerRows[0][2],
            email: customerRows[0][3],
            phone: customerRows[0][4],
            vatNumber: customerRows[0][5],
            additionalIdType: customerRows[0][6],
            additionalId: customerRows[0][7],
            address: customerRows[0][8],
          }),
          JSON.stringify(defaultOrganisation),
          stamp,
          stamp,
        );

      connection
        .prepare(
          `INSERT INTO egs_state (
            id, environment, qualification_status, last_counter,
            last_invoice_hash, csid_status, certificate_expires_at, updated_at
          ) VALUES ('egs_demo', 'SANDBOX', 'NOT_STARTED', 0, ?, 'NOT_CONNECTED', NULL, ?)`,
        )
        .run(sha256Base64("0"), stamp);

      connection
        .prepare(
          "INSERT INTO workspace_metadata (key,value,updated_at) VALUES ('seller_profile',?,?)",
        )
        .run(JSON.stringify(defaultOrganisation), stamp);
      connection
        .prepare(
          "INSERT INTO workspace_metadata (key,value,updated_at) VALUES ('demo_seed_v1','seeded',?)",
        )
        .run(stamp);
      connection
        .prepare("INSERT INTO audit_events VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(
          randomUUID(),
          "WORKSPACE_SEEDED",
          "WORKSPACE",
          "default",
          "system",
          hash({ customers: 3, quotations: 1, invoices: 1 }),
          JSON.stringify({ mode: "SANDBOX" }),
          stamp,
        );
    })
    .immediate();
}

function assertArchiveChainState(connection: Database.Database) {
  const issued = connection
    .prepare(
      "SELECT COUNT(*) count, COALESCE(MAX(counter_value),0) maximum FROM invoices WHERE immutable_at IS NOT NULL",
    )
    .get() as { count: number; maximum: number };
  const state = connection
    .prepare("SELECT * FROM egs_state WHERE id='egs_demo'")
    .get() as Record<string, unknown> | undefined;

  if (!state) {
    if (issued.count > 0)
      throw new Error(
        "EGS state is missing while immutable documents exist; issuance is locked pending recovery",
      );
    connection
      .prepare(
        `INSERT INTO egs_state (
          id, environment, qualification_status, last_counter,
          last_invoice_hash, csid_status, certificate_expires_at, updated_at
        ) VALUES ('egs_demo', 'SANDBOX', 'NOT_STARTED', 0, ?, 'NOT_CONNECTED', NULL, ?)`,
      )
      .run(sha256Base64("0"), now());
    return;
  }

  if (Number(state.last_counter) !== issued.maximum)
    throw new Error(
      "EGS counter does not match the immutable archive; issuance is locked pending recovery",
    );
  if (
    issued.count === 0 &&
    String(state.last_invoice_hash) !== sha256Base64("0")
  )
    throw new Error(
      "EGS hash state is inconsistent with an empty immutable archive",
    );
  if (issued.count > 0) {
    const documents = connection
      .prepare(
        "SELECT counter_value, previous_hash, xml_hash, archived_xml FROM invoices WHERE immutable_at IS NOT NULL ORDER BY counter_value",
      )
      .all() as Array<{
      counter_value: number;
      previous_hash: string;
      xml_hash: string;
      archived_xml: string;
    }>;
    let expectedPrevious = sha256Base64("0");
    for (const [index, document] of documents.entries()) {
      if (document.counter_value !== index + 1)
        throw new Error("EGS counter continuity check failed");
      if (
        document.previous_hash !== expectedPrevious ||
        document.xml_hash !== sha256Hex(document.archived_xml)
      )
        throw new Error("EGS archive chain check failed");
      expectedPrevious = sha256Base64(document.archived_xml);
    }
    if (expectedPrevious !== state.last_invoice_hash)
      throw new Error("EGS hash state does not match archive head");
  }
}

const postedStatuses = new Set([
  "SANDBOX_ISSUED",
  "ISSUED",
  "REPORTING_PENDING",
  "REPORTED",
  "CLEARANCE_PENDING",
  "CLEARED",
  "WARNING",
]);

function exactOutstanding(customerId: string) {
  const rows = db
    .prepare(
      "SELECT document_type, status, total, paid_amount, bad_debt_amount FROM invoices WHERE customer_id=?",
    )
    .all(customerId) as Array<{
    document_type: string;
    status: string;
    total: string;
    paid_amount: string;
    bad_debt_amount: string;
  }>;
  return Number(
    rows
      .reduce(
        (sum, row) =>
          postedStatuses.has(row.status)
            ? sum.plus(
                new Decimal(row.total)
                  .minus(row.paid_amount)
                  .minus(row.bad_debt_amount || "0")
                  .mul(row.document_type === "CREDIT_NOTE" ? -1 : 1),
              )
            : sum,
        new Decimal(0),
      )
      .toFixed(2),
  );
}

const customerNotAdded: CustomerRecord = {
  id: "",
  name: "Customer not added",
  status: "ACTIVE",
  outstanding: 0,
  createdAt: "",
};

function mapCustomer(row: Record<string, unknown>): CustomerRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    nameAr: row.name_ar ? String(row.name_ar) : undefined,
    email: row.email ? String(row.email) : undefined,
    phone: row.phone ? String(row.phone) : undefined,
    vatNumber: row.vat_number ? String(row.vat_number) : undefined,
    additionalIdType:
      row.additional_id_type as CustomerRecord["additionalIdType"],
    additionalId: row.additional_id ? String(row.additional_id) : undefined,
    address: parse<CustomerRecord["address"]>(row.address_json as string),
    status: row.status as CustomerRecord["status"],
    outstanding: Number(row.outstanding ?? 0),
    createdAt: String(row.created_at),
  };
}

function customerById(id: string) {
  if (!id) return undefined;
  const row = db.prepare("SELECT * FROM customers WHERE id=?").get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapCustomer({ ...row, outstanding: exactOutstanding(id) }) : undefined;
}

function mapQuote(row: Record<string, unknown>): QuotationRecord {
  return {
    id: String(row.id),
    number: String(row.number),
    customerId: row.customer_id ? String(row.customer_id) : "",
    customer: customerById(String(row.customer_id ?? "")) ?? customerNotAdded,
    issueDate: String(row.issue_date),
    expiryDate: row.expiry_date ? String(row.expiry_date) : undefined,
    taxEnabled: Number(row.tax_enabled ?? 1) !== 0,
    status: row.status as QuotationRecord["status"],
    currency: "SAR",
    lines: JSON.parse(String(row.lines_json)),
    notes: String(row.notes),
    terms: String(row.terms),
    subtotal: Number(row.subtotal),
    vatTotal: Number(row.vat_total),
    total: Number(row.total),
    convertedInvoiceId: row.converted_invoice_id
      ? String(row.converted_invoice_id)
      : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapInvoice(row: Record<string, unknown>): InvoiceRecord {
  const snapshot = parse<CustomerRecord>(row.customer_snapshot_json as string);
  const sellerSnapshot = parse<Party>(row.seller_snapshot_json as string);
  return {
    id: String(row.id),
    number: String(row.number),
    customerId: row.customer_id ? String(row.customer_id) : "",
    customer:
      snapshot ||
      customerById(String(row.customer_id ?? "")) ||
      customerNotAdded,
    seller: sellerSnapshot || currentOrganisation(),
    kind: row.kind as InvoiceRecord["kind"],
    documentType: row.document_type as InvoiceRecord["documentType"],
    status: row.status as DocumentStatus,
    paymentStatus: row.payment_status as InvoiceRecord["paymentStatus"],
    issueDate: String(row.issue_date),
    supplyDate: row.supply_date ? String(row.supply_date) : undefined,
    dueDate: row.due_date ? String(row.due_date) : undefined,
    currency: "SAR",
    lines: JSON.parse(String(row.lines_json)),
    notes: String(row.notes),
    paymentTerms: String(row.payment_terms),
    subtotal: Number(row.subtotal),
    vatTotal: Number(row.vat_total),
    total: Number(row.total),
    paidAmount: Number(row.paid_amount),
    badDebtAmount: Number(row.bad_debt_amount ?? 0),
    badDebtAt: row.bad_debt_at ? String(row.bad_debt_at) : undefined,
    quotationId: row.quotation_id ? String(row.quotation_id) : undefined,
    originalInvoiceId: row.original_invoice_id
      ? String(row.original_invoice_id)
      : undefined,
    originalInvoiceNumber: row.original_invoice_number
      ? String(row.original_invoice_number)
      : undefined,
    adjustmentReason: row.adjustment_reason
      ? String(row.adjustment_reason)
      : undefined,
    uuid: row.zatca_uuid ? String(row.zatca_uuid) : undefined,
    counter:
      row.counter_value === null || row.counter_value === undefined
        ? undefined
        : Number(row.counter_value),
    previousHash: row.previous_hash ? String(row.previous_hash) : undefined,
    xmlHash: row.xml_hash ? String(row.xml_hash) : undefined,
    archivedXml: row.archived_xml ? String(row.archived_xml) : undefined,
    officialHash: row.official_invoice_hash
      ? String(row.official_invoice_hash)
      : undefined,
    signedXml: row.signed_xml ? String(row.signed_xml) : undefined,
    officialArtifactAt: row.official_artifact_at
      ? String(row.official_artifact_at)
      : undefined,
    qrBase64: row.qr_base64 ? String(row.qr_base64) : undefined,
    reportingDeadline: row.reporting_deadline
      ? String(row.reporting_deadline)
      : undefined,
    zatcaRequestId: row.zatca_request_id
      ? String(row.zatca_request_id)
      : undefined,
    zatcaResponse: parse<SubmissionOutboxResponseEvidence>(
      row.zatca_response_json as string | null,
    ),
    clearedInvoice: row.cleared_invoice
      ? String(row.cleared_invoice)
      : undefined,
    zatcaResponseAt: row.zatca_response_at
      ? String(row.zatca_response_at)
      : undefined,
    submissionLastError: row.submission_last_error
      ? String(row.submission_last_error)
      : undefined,
    immutableAt: row.immutable_at ? String(row.immutable_at) : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapPayment(row: Record<string, unknown>): PaymentRecord {
  const reversedByRow = db
    .prepare("SELECT id FROM payments WHERE reversal_of=?")
    .get(String(row.id)) as { id: string } | undefined;
  return {
    id: String(row.id),
    invoiceId: String(row.invoice_id),
    invoiceNumber: String(row.invoice_number ?? ""),
    customerName: String(row.customer_name ?? ""),
    customerId: String(row.customer_id ?? ""),
    amount: Number(row.amount),
    method: row.method as PaymentRecord["method"],
    reference: String(row.reference),
    paidAt: String(row.paid_at),
    reversalOf: row.reversal_of ? String(row.reversal_of) : undefined,
    reversedBy: reversedByRow?.id,
    reversalReason: row.reversal_reason
      ? String(row.reversal_reason)
      : undefined,
    createdAt: String(row.created_at),
  };
}

// --- Outbox helpers ---

const outboxStatuses = new Set<SubmissionOutboxStatus>([
  "PENDING",
  "PROCESSING",
  "RETRY_SCHEDULED",
  "SUCCEEDED",
  "PERMANENT_FAILURE",
]);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function boundedInteger(
  value: number | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
) {
  const candidate = value ?? fallback;
  if (!Number.isFinite(candidate)) throw new Error("Value must be finite");
  return Math.min(maximum, Math.max(minimum, Math.trunc(candidate)));
}

function isoTimestamp(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid timestamp");
  return date.toISOString();
}

function stableJson(value: unknown) {
  return JSON.stringify(value, (_key, current: unknown) => {
    if (
      current &&
      typeof current === "object" &&
      !Array.isArray(current) &&
      Object.getPrototypeOf(current) === Object.prototype
    )
      return Object.fromEntries(
        Object.entries(current as Record<string, unknown>).sort(([a], [b]) =>
          a.localeCompare(b),
        ),
      );
    return current;
  });
}

function isOfficialSha256Hash(value: string) {
  const candidate = value.trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(candidate)) return false;
  const bytes = Buffer.from(candidate, "base64");
  return bytes.length === 32 && bytes.toString("base64") === candidate;
}

function isSubmissionOutboxPayload(
  value: unknown,
): value is SubmissionOutboxPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  return (
    (payload.kind === "STANDARD" || payload.kind === "SIMPLIFIED") &&
    typeof payload.uuid === "string" &&
    uuidPattern.test(payload.uuid.trim()) &&
    typeof payload.officialHash === "string" &&
    isOfficialSha256Hash(payload.officialHash) &&
    typeof payload.signedXml === "string" &&
    payload.signedXml.trim().startsWith("<") &&
    payload.artifactStage === "SIGNED" &&
    payload.hashSource === "OFFICIAL_SDK" &&
    payload.signatureVerified === true
  );
}

function mapOutbox(row: Record<string, unknown>): SubmissionOutboxRecord {
  const status = String(row.status) as SubmissionOutboxStatus;
  if (!outboxStatuses.has(status))
    throw new Error(`Unknown submission outbox status: ${status}`);
  const payload = parse<unknown>(row.payload_json as string | null);
  if (!isSubmissionOutboxPayload(payload))
    throw new Error(`Submission outbox record ${String(row.id)} has invalid payload`);
  return {
    id: String(row.id),
    invoiceId: String(row.invoice_id),
    operation: row.operation as SubmissionOutboxRecord["operation"],
    status,
    payload,
    request: parse<SubmissionOutboxRequestEvidence>(row.request_json as string | null),
    response: parse<SubmissionOutboxResponseEvidence>(row.response_json as string | null),
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    nextAttemptAt: row.next_attempt_at ? String(row.next_attempt_at) : undefined,
    lastAttemptAt: row.last_attempt_at ? String(row.last_attempt_at) : undefined,
    lastError: row.last_error ? String(row.last_error) : undefined,
    idempotencyKey: String(row.idempotency_key),
    lockedAt: row.locked_at ? String(row.locked_at) : undefined,
    lockedBy: row.locked_by ? String(row.locked_by) : undefined,
    lockExpiresAt: row.lock_expires_at ? String(row.lock_expires_at) : undefined,
    completedAt: row.completed_at ? String(row.completed_at) : undefined,
    statusChangedAt: String(row.status_changed_at ?? row.updated_at ?? row.created_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function outboxById(id: string) {
  const row = db
    .prepare("SELECT * FROM submission_outbox WHERE id=?")
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapOutbox(row) : undefined;
}

function recalcInvoicePaymentStatus(invoiceId: string) {
  const inv = repository.invoices.get(invoiceId);
  if (!inv) return;
  const rows = db
    .prepare("SELECT amount FROM payments WHERE invoice_id=?")
    .all(invoiceId) as Array<{ amount: string }>;
  const paid = rows
    .reduce((sum, r) => sum.plus(r.amount), new Decimal(0))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const badDebt = new Decimal(inv.badDebtAmount || 0);
  const remaining = new Decimal(inv.total).minus(paid).minus(badDebt);
  const paymentStatus =
    badDebt.gt(0) && remaining.lte(0)
      ? "WRITTEN_OFF"
      : remaining.lte(0)
        ? "PAID"
        : paid.gt(0)
          ? "PARTIALLY_PAID"
          : "UNPAID";
  db.prepare(
    "UPDATE invoices SET paid_amount=?, payment_status=?, updated_at=? WHERE id=?",
  ).run(paid.toFixed(2), paymentStatus, now(), invoiceId);
}

export const repository = {
  customers: {
    list: () =>
      (
        db
          .prepare("SELECT * FROM customers ORDER BY created_at DESC")
          .all() as Record<string, unknown>[]
      ).map((row) =>
        mapCustomer({ ...row, outstanding: exactOutstanding(String(row.id)) }),
      ),
    get: customerById,
    create: (input: CustomerInput) =>
      db
        .transaction(() => {
          const id = randomUUID();
          const stamp = now();
          db.prepare(
            `INSERT INTO customers (
              id, name, name_ar, email, phone, vat_number, additional_id_type,
              additional_id, address_json, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
          ).run(
            id,
            input.name.trim(),
            clean(input.nameAr) ?? null,
            clean(input.email) ?? null,
            clean(input.phone) ?? null,
            clean(input.vatNumber) ?? null,
            input.additionalId ? (input.additionalIdType ?? "CRN") : null,
            clean(input.additionalId) ?? null,
            input.address ? JSON.stringify(input.address) : null,
            stamp,
            stamp,
          );
          const record = customerById(id)!;
          audit("CUSTOMER_CREATED", "CUSTOMER", id, record);
          return record;
        })
        .immediate(),
    update: (id: string, input: CustomerInput) =>
      db
        .transaction(() => {
          if (!customerById(id)) throw new DomainError("Customer not found", 404);
          db.prepare(
            `UPDATE customers
             SET name=?, name_ar=?, email=?, phone=?, vat_number=?,
                 additional_id_type=?, additional_id=?, address_json=?, updated_at=?
             WHERE id=?`,
          ).run(
            input.name.trim(),
            clean(input.nameAr) ?? null,
            clean(input.email) ?? null,
            clean(input.phone) ?? null,
            clean(input.vatNumber) ?? null,
            input.additionalId ? (input.additionalIdType ?? "CRN") : null,
            clean(input.additionalId) ?? null,
            input.address ? JSON.stringify(input.address) : null,
            now(),
            id,
          );
          const record = customerById(id)!;
          audit("CUSTOMER_UPDATED", "CUSTOMER", id, record);
          return record;
        })
        .immediate(),
  },

  items: {
    list: () =>
      (
        db
          .prepare("SELECT * FROM catalog_items ORDER BY created_at DESC")
          .all() as Record<string, unknown>[]
      ).map(
        (row): CatalogItem => ({
          id: String(row.id),
          sku: String(row.sku),
          name: String(row.name),
          description: String(row.description),
          unitCode: String(row.unit_code),
          unitPrice: Number(row.unit_price),
          vatCategory: row.vat_category as CatalogItem["vatCategory"],
          vatRate: Number(row.vat_rate),
          active: Boolean(row.active),
          createdAt: String(row.created_at),
        }),
      ),
    create: (input: CatalogItemInput) =>
      db
        .transaction(() => {
          const id = randomUUID();
          const stamp = now();
          db.prepare(
            "INSERT INTO catalog_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
          ).run(
            id,
            input.sku.trim(),
            input.name.trim(),
            input.description.trim(),
            input.unitCode.trim(),
            new Decimal(input.unitPrice).toFixed(2),
            input.vatCategory,
            new Decimal(input.vatRate).toFixed(2),
            stamp,
            stamp,
          );
          const record = repository.items.list().find((item) => item.id === id)!;
          audit("ITEM_CREATED", "CATALOG_ITEM", id, record);
          return record;
        })
        .immediate(),
  },

  quotations: {
    list: () =>
      (
        db
          .prepare("SELECT * FROM quotations ORDER BY created_at DESC")
          .all() as Record<string, unknown>[]
      ).map(mapQuote),
    get: (id: string) => {
      const row = db
        .prepare("SELECT * FROM quotations WHERE id=?")
        .get(id) as Record<string, unknown> | undefined;
      return row ? mapQuote(row) : undefined;
    },
    create: (input: QuotationInput) =>
      db
        .transaction(() => {
          const customerId = clean(input.customerId);
          if (customerId && !customerById(customerId))
            throw new DomainError("Customer not found", 404);
          const id = randomUUID();
          const stamp = now();
          const taxEnabled = input.taxEnabled ?? true;
          const totals = documentTotals({ lines: input.lines }, taxEnabled);
          db.prepare(
            `INSERT INTO quotations (
              id, number, customer_id, issue_date, expiry_date, tax_enabled,
              status, currency, lines_json, notes, terms, subtotal, vat_total,
              total, converted_invoice_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', 'SAR', ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
          ).run(
            id,
            nextNumber("quotations", "QUO"),
            customerId ?? null,
            input.issueDate || "",
            input.expiryDate || "",
            taxEnabled ? 1 : 0,
            JSON.stringify(input.lines),
            input.notes ?? "",
            input.terms ?? "",
            String(totals.taxable),
            String(totals.vat),
            String(totals.total),
            stamp,
            stamp,
          );
          const record = repository.quotations.get(id)!;
          audit("QUOTATION_CREATED", "QUOTATION", id, record);
          return record;
        })
        .immediate(),
    updateDraft: (id: string, input: QuotationInput) =>
      db
        .transaction(() => {
          const current = repository.quotations.get(id);
          if (!current) throw new DomainError("Quotation not found", 404);
          if (current.status !== "DRAFT")
            throw new DomainError("Only draft quotations can be edited", 409);
          const customerId = clean(input.customerId);
          if (customerId && !customerById(customerId))
            throw new DomainError("Customer not found", 404);
          const taxEnabled = input.taxEnabled ?? current.taxEnabled;
          const totals = documentTotals({ lines: input.lines }, taxEnabled);
          db.prepare(
            `UPDATE quotations
             SET customer_id=?, issue_date=?, expiry_date=?, tax_enabled=?,
                 lines_json=?, notes=?, terms=?, subtotal=?, vat_total=?,
                 total=?, updated_at=?
             WHERE id=?`,
          ).run(
            customerId ?? null,
            input.issueDate || "",
            input.expiryDate || "",
            taxEnabled ? 1 : 0,
            JSON.stringify(input.lines),
            input.notes ?? "",
            input.terms ?? "",
            String(totals.taxable),
            String(totals.vat),
            String(totals.total),
            now(),
            id,
          );
          const record = repository.quotations.get(id)!;
          audit("QUOTATION_UPDATED", "QUOTATION", id, record);
          return record;
        })
        .immediate(),
    removeDraft: (id: string) =>
      db
        .transaction(() => {
          const current = repository.quotations.get(id);
          if (!current) throw new DomainError("Quotation not found", 404);
          if (current.status !== "DRAFT")
            throw new DomainError("Only draft quotations can be deleted", 409);
          db.prepare("DELETE FROM quotations WHERE id=?").run(id);
          audit("QUOTATION_DELETED", "QUOTATION", id, { number: current.number });
        })
        .immediate(),
    transition: (
      id: string,
      status: "SENT" | "ACCEPTED" | "DECLINED" | "EXPIRED",
    ) =>
      db
        .transaction(() => {
          const quote = repository.quotations.get(id);
          if (!quote) throw new DomainError("Quotation not found", 404);
          if (quote.status === "CONVERTED")
            throw new DomainError("Converted quotations cannot change status", 409);
          const allowed: Record<string, string[]> = {
            DRAFT: ["SENT"],
            SENT: ["ACCEPTED", "DECLINED", "EXPIRED"],
          };
          if (!allowed[quote.status]?.includes(status))
            throw new DomainError(
              `Cannot transition quotation from ${quote.status} to ${status}`,
              409,
            );
          if (status === "SENT") {
            const ready = quotationReadySchema.safeParse(quote);
            if (!ready.success)
              throw new DomainError(
                `Complete the quotation before marking sent: ${ready.error.issues.map((i) => i.message).join("; ")}`,
                400,
              );
          }
          db.prepare(
            "UPDATE quotations SET status=?, updated_at=? WHERE id=?",
          ).run(status, now(), id);
          const updated = repository.quotations.get(id)!;
          audit("QUOTATION_TRANSITIONED", "QUOTATION", id, {
            from: quote.status,
            to: status,
          });
          return updated;
        })
        .immediate(),
    duplicate: (id: string) => {
      const source = repository.quotations.get(id);
      if (!source) throw new DomainError("Quotation not found", 404);
      const issueDate = riyadhDate();
      return repository.quotations.create({
        customerId: source.customerId,
        issueDate,
        expiryDate: addCalendarDays(issueDate, 14),
        taxEnabled: source.taxEnabled,
        lines: source.lines.map((line) => ({ ...line, id: randomUUID() })),
        notes: source.notes,
        terms: source.terms,
      });
    },
    convert: (id: string, kind: DocumentKind = "STANDARD") =>
      db
        .transaction(() => {
          const quote = repository.quotations.get(id);
          if (!quote) throw new DomainError("Quotation not found", 404);
          if (quote.convertedInvoiceId) {
            return repository.invoices.get(quote.convertedInvoiceId)!;
          }
          const ready = quotationReadySchema.safeParse(quote);
          if (!ready.success)
            throw new DomainError(
              `Complete the quotation before converting: ${ready.error.issues.map((i) => i.message).join("; ")}`,
              400,
            );
          const issueDate = riyadhDate();
          const invoice = repository.invoices.create({
            customerId: quote.customerId,
            kind,
            issueDate,
            supplyDate: issueDate,
            dueDate: addCalendarDays(issueDate, 30),
            lines: quote.lines.map((line) => ({ ...line, id: randomUUID() })),
            notes: quote.notes,
            paymentTerms: quote.terms,
            quotationId: quote.id,
          });
          db.prepare(
            "UPDATE quotations SET status='CONVERTED', converted_invoice_id=?, updated_at=? WHERE id=?",
          ).run(invoice.id, now(), id);
          audit("QUOTATION_CONVERTED", "QUOTATION", id, {
            invoiceId: invoice.id,
            kind,
          });
          return invoice;
        })
        .immediate(),
  },

  invoices: {
    list: () =>
      (
        db
          .prepare("SELECT * FROM invoices ORDER BY created_at DESC")
          .all() as Record<string, unknown>[]
      ).map(mapInvoice),
    get: (id: string) => {
      const row = db
        .prepare("SELECT * FROM invoices WHERE id=?")
        .get(id) as Record<string, unknown> | undefined;
      return row ? mapInvoice(row) : undefined;
    },
    create: (input: InvoiceInput) =>
      db
        .transaction(() => {
          const customerId = clean(input.customerId);
          const customer = customerId ? customerById(customerId) : undefined;
          if (customerId && !customer)
            throw new DomainError("Customer not found", 404);
          const id = randomUUID();
          const stamp = now();
          const documentType = input.documentType ?? "INVOICE";
          const prefix =
            documentType === "CREDIT_NOTE"
              ? "CRN"
              : documentType === "DEBIT_NOTE"
                ? "DBN"
                : "INV";
          const totals = documentTotals({ lines: input.lines });
          const seller = currentOrganisation();
          db.prepare(
            `INSERT INTO invoices (
              id, number, customer_id, kind, document_type, status, payment_status,
              issue_date, supply_date, due_date, currency, lines_json, notes,
              payment_terms, subtotal, vat_total, total, paid_amount, quotation_id,
              customer_snapshot_json, seller_snapshot_json, original_invoice_id,
              original_invoice_number, adjustment_reason, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'DRAFT', 'UNPAID', ?, ?, ?, 'SAR', ?, ?, ?, ?, ?, ?, '0', ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            id,
            nextNumber("invoices", prefix),
            customerId ?? null,
            input.kind,
            documentType,
            input.issueDate || "",
            clean(input.supplyDate) ?? null,
            clean(input.dueDate) ?? null,
            JSON.stringify(input.lines),
            input.notes ?? "",
            input.paymentTerms ?? "",
            String(totals.taxable),
            String(totals.vat),
            String(totals.total),
            clean(input.quotationId) ?? null,
            customer ? JSON.stringify(customer) : null,
            JSON.stringify(seller),
            clean(input.originalInvoiceId) ?? null,
            clean(input.originalInvoiceNumber) ?? null,
            clean(input.adjustmentReason) ?? null,
            stamp,
            stamp,
          );
          const record = repository.invoices.get(id)!;
          audit("INVOICE_CREATED", "INVOICE", id, record);
          return record;
        })
        .immediate(),
    updateDraft: (id: string, input: InvoiceInput) =>
      db
        .transaction(() => {
          const current = repository.invoices.get(id);
          if (!current) throw new DomainError("Invoice not found", 404);
          if (current.status !== "DRAFT" || current.immutableAt)
            throw new DomainError("Issued invoices cannot be edited", 409);
          const customerId = clean(input.customerId);
          const customer = customerId ? customerById(customerId) : undefined;
          if (customerId && !customer)
            throw new DomainError("Customer not found", 404);
          const totals = documentTotals({ lines: input.lines });
          db.prepare(
            `UPDATE invoices
             SET customer_id=?, kind=?, issue_date=?, supply_date=?, due_date=?,
                 lines_json=?, notes=?, payment_terms=?, subtotal=?, vat_total=?,
                 total=?, customer_snapshot_json=?, updated_at=?
             WHERE id=?`,
          ).run(
            customerId ?? null,
            input.kind,
            input.issueDate || "",
            clean(input.supplyDate) ?? null,
            clean(input.dueDate) ?? null,
            JSON.stringify(input.lines),
            input.notes ?? "",
            input.paymentTerms ?? "",
            String(totals.taxable),
            String(totals.vat),
            String(totals.total),
            customer ? JSON.stringify(customer) : null,
            now(),
            id,
          );
          const record = repository.invoices.get(id)!;
          audit("INVOICE_DRAFT_UPDATED", "INVOICE", id, record);
          return record;
        })
        .immediate(),
    removeDraft: (id: string) =>
      db
        .transaction(() => {
          const current = repository.invoices.get(id);
          if (!current) throw new DomainError("Invoice not found", 404);
          if (current.status !== "DRAFT" || current.immutableAt)
            throw new DomainError("Issued invoices cannot be deleted", 409);
          if (current.quotationId)
            throw new DomainError(
              "Invoices converted from a quotation cannot be deleted",
              409,
            );
          db.prepare("DELETE FROM invoices WHERE id=?").run(id);
          audit("INVOICE_DRAFT_DELETED", "INVOICE", id, { number: current.number });
        })
        .immediate(),
    issueSandbox: (id: string) =>
      db
        .transaction(() => {
          const inv = repository.invoices.get(id);
          if (!inv) throw new Error("Invoice not found");
          if (inv.status !== "DRAFT" || inv.immutableAt)
            throw new Error("Only an unfrozen draft can be issued");
          if (!inv.customerId)
            throw new Error("Add a customer before issuing. Your draft is saved.");
          if (!hasConfiguredOrganisation())
            throw new Error(
              "Save your company details before issuing. Your draft is saved.",
            );
          const ready = invoiceReadySchema.safeParse(inv);
          if (!ready.success)
            throw new Error(
              `Complete the invoice before issuing: ${ready.error.issues.map((issue) => issue.message).join("; ")}`,
            );
          const state = repository.egs.get();
          if (!state) throw new Error("EGS state is not initialized");
          const issuedAt = new Date();
          const trustedIssueDate = riyadhDate(issuedAt);
          const trustedIssueTime = riyadhTime(issuedAt);
          if (inv.dueDate && inv.dueDate < trustedIssueDate)
            throw new Error(
              "Due date cannot be before the trusted issue date",
            );
          const counter = Number(state.last_counter) + 1;
          const uuid = randomUUID();
          const totals = documentTotals({ lines: inv.lines });
          const fiscal: FiscalDocument = {
            id: inv.id,
            number: inv.number,
            uuid,
            kind: inv.kind,
            documentType: inv.documentType,
            status: "SANDBOX_ISSUED",
            customer: inv.customer,
            seller: inv.seller,
            issueDate: trustedIssueDate,
            issueTime: trustedIssueTime,
            supplyDate: inv.supplyDate,
            currency: "SAR",
            taxCurrency: "SAR",
            paymentMeans: "30",
            lines: inv.lines,
            originalInvoiceNumber: inv.originalInvoiceNumber,
            adjustmentReason: inv.adjustmentReason,
            counter,
            previousHash:
              counter === 1 ? ZATCA_GENESIS_PIH : String(state.last_invoice_hash),
            immutableAt: issuedAt.toISOString(),
            complianceVersion: "ZATCA-PHASE2-2026",
          };
          const errors = validateFiscalDocument(fiscal).filter(
            (issue) => issue.severity === "ERROR",
          );
          if (errors.length)
            throw new Error(
              errors.map((issue) => `${issue.code}: ${issue.message}`).join(" | "),
            );

          const xml = buildInvoiceXml(fiscal);
          const xmlHash = sha256Hex(xml);
          const nextHash = sha256Base64(xml);

          let qrBase64 = buildPhase1Qr({
            sellerName: inv.seller.name,
            vatNumber: inv.seller.vatNumber || "",
            timestamp: `${trustedIssueDate}T${trustedIssueTime}`,
            invoiceTotal: totals.total.toFixed(2),
            vatTotal: totals.vat.toFixed(2),
          });
          let officialHash: string | null = null;
          let signedXml: string | null = null;
          let officialArtifactAt: string | null = null;

          if (process.env.NODE_ENV !== "test") {
            const creds = loadStoredZatcaCredentials();
            if (creds) {
              try {
                const signingCert =
                  creds.environment === "developer-portal"
                    ? creds.complianceCsid.binarySecurityToken
                    : (creds.productionCsid ?? creds.complianceCsid)
                        .binarySecurityToken;
                const signed = signInvoiceXml(xml, {
                  certificate: signingCert,
                  privateKeyPem: creds.privateKeyPem,
                });
                qrBase64 = signed.qrBase64;
                officialHash = signed.xmlHash;
                signedXml = signed.signedXml;
                officialArtifactAt = issuedAt.toISOString();
              } catch {
                // Keep Phase 1 QR fallback if stored credentials do not match.
              }
            }
          }

          const reportingDeadline =
            inv.kind === "SIMPLIFIED"
              ? new Date(issuedAt.getTime() + 24 * 60 * 60 * 1000).toISOString()
              : null;

          db.prepare(
            `UPDATE invoices
             SET status='SANDBOX_ISSUED', issue_date=?, zatca_uuid=?, counter_value=?,
                 previous_hash=?, xml_hash=?, archived_xml=?, qr_base64=?,
                 official_invoice_hash=?, signed_xml=?, official_artifact_at=?,
                 immutable_at=?, reporting_deadline=?, seller_snapshot_json=?, updated_at=?
             WHERE id=?`,
          ).run(
            trustedIssueDate,
            uuid,
            counter,
            state.last_invoice_hash,
            xmlHash,
            xml,
            qrBase64,
            officialHash,
            signedXml,
            officialArtifactAt,
            issuedAt.toISOString(),
            reportingDeadline,
            JSON.stringify(inv.seller),
            issuedAt.toISOString(),
            id,
          );
          db.prepare(
            "UPDATE egs_state SET last_counter=?, last_invoice_hash=?, updated_at=? WHERE id='egs_demo'",
          ).run(counter, nextHash, issuedAt.toISOString());
          audit("INVOICE_SANDBOX_ISSUED", "INVOICE", id, {
            counter,
            uuid,
            xmlHash,
            officialHash,
            qrPhase: officialHash ? 2 : 1,
          });
          return repository.invoices.get(id)!;
        })
        .immediate(),
    prepareForZatca: (id: string) => {
      const inv = repository.invoices.get(id);
      if (!inv) throw new DomainError("Invoice not found", 404);
      if (!inv.customerId)
        throw new DomainError("Add a customer before submitting to ZATCA.", 400);
      if (!hasConfiguredOrganisation())
        throw new DomainError(
          "Save your company details before submitting to ZATCA.",
          400,
        );
      const ready = invoiceReadySchema.safeParse(inv);
      if (!ready.success)
        throw new DomainError(
          `Complete the invoice first: ${ready.error.issues.map((i) => i.message).join("; ")}`,
          400,
        );
      const state = repository.egs.get();
      if (!state) throw new Error("EGS state is not initialized");
      const nowDate = new Date();
      const trustedIssueDate = inv.immutableAt ? inv.issueDate : riyadhDate(nowDate);
      const trustedIssueTime = riyadhTime(
        inv.immutableAt ? new Date(inv.immutableAt) : nowDate,
      );
      const counter = inv.counter ?? Number(state.last_counter) + 1;
      const uuid = inv.uuid ?? randomUUID();
      const previousHash =
        counter === 1
          ? ZATCA_GENESIS_PIH
          : inv.previousHash || String(state.last_invoice_hash);
      const fiscal: FiscalDocument = {
        id: inv.id,
        number: inv.number,
        uuid,
        kind: inv.kind,
        documentType: inv.documentType,
        status: inv.status,
        customer: inv.customer,
        seller: inv.seller,
        issueDate: trustedIssueDate,
        issueTime: trustedIssueTime,
        supplyDate: inv.supplyDate,
        currency: "SAR",
        taxCurrency: "SAR",
        paymentMeans: "30",
        lines: inv.lines,
        originalInvoiceNumber: inv.originalInvoiceNumber,
        adjustmentReason: inv.adjustmentReason,
        counter,
        previousHash,
        immutableAt: inv.immutableAt ?? nowDate.toISOString(),
        complianceVersion: "ZATCA-PHASE2-V2",
      };
      const errors = validateFiscalDocument(fiscal).filter(
        (issue) => issue.severity === "ERROR",
      );
      if (errors.length)
        throw new DomainError(
          errors.map((issue) => `${issue.code}: ${issue.message}`).join(" | "),
          400,
        );
      return { invoice: inv, fiscal, state, nowDate };
    },
    commitZatcaSubmission: (
      id: string,
      fiscal: FiscalDocument,
      result: ZatcaLiveSubmissionResult,
    ) =>
      db
        .transaction(() => {
          const inv = repository.invoices.get(id);
          if (!inv) throw new Error("Invoice not found");
          const state = repository.egs.get();
          const stamp = now();
          const clearedBase64 = result.clearedXml
            ? Buffer.from(result.clearedXml, "utf8").toString("base64")
            : null;
          const isProductionLive =
            result.environment === "production" && !isDemoMode();
          const targetStatus: DocumentStatus = isProductionLive
            ? result.ok
              ? inv.kind === "STANDARD"
                ? "CLEARED"
                : "REPORTED"
              : "REJECTED"
            : "SANDBOX_ISSUED";
          const responseEvidence: SubmissionOutboxResponseEvidence = {
            schemaVersion: 1,
            outcome: result.ok ? "SUCCESS" : "OFFICIAL_REJECTION",
            officialRejection: !result.ok && result.errors.length > 0,
            invoiceStatus: result.ok
              ? inv.kind === "STANDARD"
                ? "CLEARED"
                : "REPORTED"
              : "REJECTED",
            code: result.ok ? null : (result.errors[0]?.code ?? "ZATCA_ERROR"),
            error: result.ok
              ? null
              : (result.errors[0]?.message ?? "ZATCA validation failed"),
            processedAt: stamp,
            received: true,
            httpStatus: result.httpStatus,
            requestId: null,
            environment: result.environment,
            clearanceStatus: result.clearanceStatus,
            reportingStatus: result.reportingStatus,
            clearedInvoice: clearedBase64,
            validationResults: {
              status: result.validationStatus,
              endpoint: result.endpoint,
              qrSource: result.qrSource,
              note: result.note ?? null,
              errorMessages: result.errors,
              warningMessages: result.warnings,
            },
            clientError: null,
            rawBody: null,
          };

          if (!inv.immutableAt) {
            const unsignedXml = buildInvoiceXml(fiscal);
            const xmlHash = sha256Hex(unsignedXml);
            const nextHash = sha256Base64(unsignedXml);
            const counter = fiscal.counter ?? Number(state.last_counter) + 1;
            const reportingDeadline =
              inv.kind === "SIMPLIFIED"
                ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
                : null;
            db.prepare(
              `UPDATE invoices
               SET status=?, issue_date=?, zatca_uuid=?, counter_value=?,
                   previous_hash=?, xml_hash=?, archived_xml=?, qr_base64=?,
                   official_invoice_hash=?, signed_xml=?, official_artifact_at=?,
                   zatca_response_json=?, cleared_invoice=?, zatca_response_at=?,
                   submission_last_error=?, immutable_at=?, reporting_deadline=?,
                   seller_snapshot_json=?, updated_at=?
               WHERE id=?`,
            ).run(
              targetStatus,
              fiscal.issueDate,
              fiscal.uuid,
              counter,
              state.last_invoice_hash,
              xmlHash,
              unsignedXml,
              result.qrBase64,
              result.invoiceHash,
              result.signedXml,
              stamp,
              JSON.stringify(responseEvidence),
              clearedBase64,
              stamp,
              result.ok ? null : responseEvidence.error,
              stamp,
              reportingDeadline,
              JSON.stringify(inv.seller),
              stamp,
              id,
            );
            db.prepare(
              "UPDATE egs_state SET last_counter=?, last_invoice_hash=?, updated_at=? WHERE id='egs_demo'",
            ).run(counter, nextHash, stamp);
          } else {
            db.prepare(
              `UPDATE invoices
               SET official_invoice_hash=COALESCE(official_invoice_hash, ?),
                   signed_xml=COALESCE(signed_xml, ?),
                   official_artifact_at=COALESCE(official_artifact_at, ?),
                   zatca_response_json=COALESCE(zatca_response_json, ?),
                   cleared_invoice=COALESCE(cleared_invoice, ?),
                   zatca_response_at=COALESCE(zatca_response_at, ?),
                   submission_last_error=?,
                   updated_at=?
               WHERE id=?`,
            ).run(
              result.invoiceHash,
              result.signedXml,
              stamp,
              JSON.stringify(responseEvidence),
              clearedBase64,
              stamp,
              result.ok ? null : responseEvidence.error,
              stamp,
              id,
            );
          }
          audit("INVOICE_ZATCA_SUBMITTED", "INVOICE", id, {
            environment: result.environment,
            endpoint: result.endpoint,
            ok: result.ok,
            validationStatus: result.validationStatus,
            clearanceStatus: result.clearanceStatus,
            reportingStatus: result.reportingStatus,
          });
          return repository.invoices.get(id)!;
        })
        .immediate(),
    duplicate: (id: string) => {
      const source = repository.invoices.get(id);
      if (!source) throw new DomainError("Invoice not found", 404);
      const issueDate = riyadhDate();
      return repository.invoices.create({
        customerId: source.customerId,
        kind: source.kind,
        documentType: source.documentType,
        issueDate,
        supplyDate: issueDate,
        dueDate:
          source.documentType === "CREDIT_NOTE"
            ? undefined
            : addCalendarDays(issueDate, 30),
        lines: source.lines.map((line) => ({ ...line, id: randomUUID() })),
        notes: source.notes,
        paymentTerms: source.paymentTerms,
        originalInvoiceId: source.originalInvoiceId,
        originalInvoiceNumber: source.originalInvoiceNumber,
        adjustmentReason: source.adjustmentReason,
      });
    },
    createNote: (
      id: string,
      type: "CREDIT_NOTE" | "DEBIT_NOTE",
      reason: string,
    ) =>
      db
        .transaction(() => {
          const original = repository.invoices.get(id);
          if (!original) throw new DomainError("Original invoice not found", 404);
          if (original.documentType !== "INVOICE")
            throw new DomainError(
              "Create credit/debit notes from the original invoice",
              400,
            );
          if (!original.immutableAt || !isCollectableInvoiceStatus(original))
            throw new DomainError(
              "Notes require an issued immutable invoice",
              409,
            );
          if (!reason.trim())
            throw new DomainError("A correction reason is required", 400);
          const today = riyadhDate();
          const created = repository.invoices.create({
            customerId: original.customerId,
            kind: original.kind,
            documentType: type,
            issueDate: today,
            supplyDate: today,
            lines: original.lines.map((line) => ({ ...line, id: randomUUID() })),
            notes: reason.trim(),
            paymentTerms: original.paymentTerms,
            originalInvoiceId: original.id,
            originalInvoiceNumber: original.number,
            adjustmentReason: reason.trim(),
          });
          audit("TAX_NOTE_CREATED", "INVOICE", created.id, {
            originalInvoiceId: original.id,
            type,
          });
          return created;
        })
        .immediate(),
    recordBadDebt: (id: string) =>
      db
        .transaction(() => {
          const inv = repository.invoices.get(id);
          if (!inv) throw new DomainError("Invoice not found", 404);
          if (!isCollectableInvoiceStatus(inv))
            throw new DomainError(
              "Only collectable issued invoices can be written off",
              409,
            );
          const remaining = new Decimal(inv.total)
            .minus(inv.paidAmount)
            .minus(inv.badDebtAmount);
          if (remaining.lte(0))
            throw new DomainError("This invoice has no remaining balance", 409);
          const nextBadDebt = new Decimal(inv.badDebtAmount).plus(remaining);
          const stamp = now();
          db.prepare(
            "UPDATE invoices SET bad_debt_amount=?, bad_debt_at=?, payment_status='WRITTEN_OFF', updated_at=? WHERE id=?",
          ).run(nextBadDebt.toFixed(2), stamp, stamp, id);
          audit("INVOICE_BAD_DEBT_RECORDED", "INVOICE", id, {
            amount: remaining.toFixed(2),
          });
          return repository.invoices.get(id)!;
        })
        .immediate(),
  },

  payments: {
    list: () =>
      (
        db
          .prepare(
            `SELECT p.*, i.number invoice_number, i.customer_id,
                    COALESCE(c.name, 'Customer') customer_name
             FROM payments p
             JOIN invoices i ON i.id = p.invoice_id
             LEFT JOIN customers c ON c.id = i.customer_id
             ORDER BY p.paid_at DESC, p.created_at DESC`,
          )
          .all() as Record<string, unknown>[]
      ).map(mapPayment),
    create: (
      invoiceId: string,
      amount: number,
      method: PaymentRecord["method"],
      reference: string,
      paidAt: string,
      options: { idempotencyKey?: string } = {},
    ) =>
      db
        .transaction(() => {
          const decimalAmount = new Decimal(amount);
          if (
            !decimalAmount.isFinite() ||
            decimalAmount.lte(0) ||
            decimalAmount.decimalPlaces() > 2
          ) {
            throw new DomainError(
              "Payment amount must be positive with at most two decimal places",
              400,
            );
          }
          const idempotencyKey = clean(options.idempotencyKey);
          if (idempotencyKey) {
            const existing = db
              .prepare(
                `SELECT p.*, i.number invoice_number, i.customer_id,
                        COALESCE(c.name, 'Customer') customer_name
                 FROM payments p
                 JOIN invoices i ON i.id = p.invoice_id
                 LEFT JOIN customers c ON c.id = i.customer_id
                 WHERE p.idempotency_key=?`,
              )
              .get(idempotencyKey) as Record<string, unknown> | undefined;
            if (existing) return mapPayment(existing);
          }
          const inv = repository.invoices.get(invoiceId);
          if (!inv) throw new DomainError("Invoice not found", 404);
          if (!isCollectableInvoiceStatus(inv))
            throw new DomainError(
              "Payments can only be recorded on collectable issued invoices",
              409,
            );
          const remaining = new Decimal(inv.total)
            .minus(inv.paidAmount)
            .minus(inv.badDebtAmount);
          if (decimalAmount.gt(remaining))
            throw new DomainError(
              `Payment exceeds remaining balance (${remaining.toFixed(2)} SAR)`,
              400,
            );
          const id = randomUUID();
          const stamp = now();
          db.prepare(
            `INSERT INTO payments (
              id, invoice_id, amount, method, reference, paid_at,
              reversal_of, reversal_reason, idempotency_key, request_hash, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`,
          ).run(
            id,
            invoiceId,
            decimalAmount.toFixed(2),
            method,
            reference.trim(),
            paidAt,
            idempotencyKey ?? null,
            hash({ invoiceId, amount: decimalAmount.toFixed(2), method, reference, paidAt }),
            stamp,
          );
          recalcInvoicePaymentStatus(invoiceId);
          const created = repository.payments.list().find((p) => p.id === id)!;
          audit("PAYMENT_RECORDED", "INVOICE", invoiceId, created);
          return created;
        })
        .immediate(),
    reverse: (paymentId: string, reason: string) =>
      db
        .transaction(() => {
          const original = db
            .prepare("SELECT * FROM payments WHERE id=?")
            .get(paymentId) as Record<string, unknown> | undefined;
          if (!original) throw new DomainError("Payment not found", 404);
          if (original.reversal_of)
            throw new DomainError("Cannot reverse a reversal entry", 409);
          const existing = db
            .prepare("SELECT id FROM payments WHERE reversal_of=?")
            .get(paymentId);
          if (existing)
            throw new DomainError("Payment was already reversed", 409);
          const id = randomUUID();
          const stamp = now();
          const negAmount = new Decimal(String(original.amount)).neg();
          db.prepare(
            `INSERT INTO payments (
              id, invoice_id, amount, method, reference, paid_at,
              reversal_of, reversal_reason, idempotency_key, request_hash, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
          ).run(
            id,
            String(original.invoice_id),
            negAmount.toFixed(2),
            String(original.method),
            `Reversal: ${String(original.reference)}`,
            stamp,
            paymentId,
            reason.trim(),
            stamp,
          );
          recalcInvoicePaymentStatus(String(original.invoice_id));
          const created = repository.payments.list().find((p) => p.id === id)!;
          audit("PAYMENT_REVERSED", "INVOICE", String(original.invoice_id), created);
          return created;
        })
        .immediate(),
  },

  outbox: {
    enqueue: (input: SubmissionOutboxEnqueueInput) =>
      db
        .transaction(() => {
          const invoice = repository.invoices.get(input.invoiceId);
          if (!invoice) throw new Error("Invoice not found");
          if (!isSubmissionOutboxPayload(input.payload))
            throw new Error("Invalid signed outbox payload");
          const idempotencyKey = input.idempotencyKey.trim();
          const existing = db
            .prepare("SELECT * FROM submission_outbox WHERE idempotency_key=?")
            .get(idempotencyKey) as Record<string, unknown> | undefined;
          if (existing) return mapOutbox(existing);
          const id = randomUUID();
          const stamp = now();
          db.prepare(
            `INSERT INTO submission_outbox (
              id, invoice_id, operation, status, payload_json, attempts, max_attempts,
              next_attempt_at, idempotency_key, status_changed_at, created_at, updated_at
            ) VALUES (?, ?, ?, 'PENDING', ?, 0, ?, ?, ?, ?, ?, ?)`,
          ).run(
            id,
            input.invoiceId,
            input.operation,
            stableJson(input.payload),
            boundedInteger(input.maxAttempts, 8, 1, 20),
            input.nextAttemptAt ? isoTimestamp(input.nextAttemptAt) : stamp,
            idempotencyKey,
            stamp,
            stamp,
            stamp,
          );
          return outboxById(id)!;
        })
        .immediate(),
    list: (filters: SubmissionOutboxListFilters = {}) => {
      const clauses: string[] = [];
      const params: Array<string | number> = [];
      if (filters.invoiceId) {
        clauses.push("invoice_id=?");
        params.push(filters.invoiceId);
      }
      if (filters.operation) {
        clauses.push("operation=?");
        params.push(filters.operation);
      }
      if (filters.status) {
        const statuses = Array.isArray(filters.status)
          ? filters.status
          : [filters.status];
        clauses.push(`status IN (${statuses.map(() => "?").join(",")})`);
        params.push(...statuses);
      }
      params.push(boundedInteger(filters.limit, 200, 1, 1000));
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      return (
        db
          .prepare(
            `SELECT * FROM submission_outbox ${where} ORDER BY created_at DESC LIMIT ?`,
          )
          .all(...params) as Record<string, unknown>[]
      ).map(mapOutbox);
    },
    get: outboxById,
    claimDueWork: (input: SubmissionOutboxClaimInput) =>
      db
        .transaction(() => {
          const workerId = input.workerId.trim();
          const stamp = isoTimestamp(input.at);
          const limit = boundedInteger(input.limit, 10, 1, 100);
          const lockTtlMs = boundedInteger(input.lockTtlMs, 60_000, 5_000, 3_600_000);
          const lockExpiresAt = new Date(
            new Date(stamp).getTime() + lockTtlMs,
          ).toISOString();
          const due = db
            .prepare(
              `SELECT id FROM submission_outbox
               WHERE attempts < max_attempts AND (
                 (status IN ('PENDING','RETRY_SCHEDULED') AND COALESCE(next_attempt_at, created_at) <= ?)
                 OR (status='PROCESSING' AND (lock_expires_at IS NULL OR lock_expires_at <= ?))
               )
               ORDER BY COALESCE(next_attempt_at, created_at), created_at, id
               LIMIT ?`,
            )
            .all(stamp, stamp, limit) as Array<{ id: string }>;
          if (!due.length) return [];
          const ids = due.map(({ id }) => id);
          db.prepare(
            `UPDATE submission_outbox
             SET status='PROCESSING', attempts=attempts+1, last_attempt_at=?,
                 locked_at=?, locked_by=?, lock_expires_at=?,
                 status_changed_at=?, updated_at=?
             WHERE id IN (${ids.map(() => "?").join(",")})`,
          ).run(stamp, stamp, workerId, lockExpiresAt, stamp, stamp, ...ids);
          return ids.map((id) => outboxById(id)!);
        })
        .immediate(),
    markSuccess: (
      id: string,
      workerId: string,
      evidence?: SubmissionOutboxAttemptEvidence,
    ) =>
      db
        .transaction(() => {
          const current = outboxById(id);
          if (!current) throw new Error("Outbox record not found");
          if (current.status === "SUCCEEDED") return current;
          if (current.lockedBy !== workerId.trim())
            throw new Error("Outbox record is not claimed by this worker");
          const stamp = now();
          db.prepare(
            `UPDATE submission_outbox
             SET status='SUCCEEDED', request_json=COALESCE(?, request_json),
                 response_json=COALESCE(?, response_json), next_attempt_at=NULL,
                 last_error=NULL, locked_at=NULL, locked_by=NULL, lock_expires_at=NULL,
                 completed_at=?, status_changed_at=?, updated_at=?
             WHERE id=?`,
          ).run(
            evidence?.request ? stableJson(evidence.request) : null,
            evidence?.response ? stableJson(evidence.response) : null,
            stamp,
            stamp,
            stamp,
            id,
          );
          return outboxById(id)!;
        })
        .immediate(),
    scheduleRetry: (
      id: string,
      workerId: string,
      error: string,
      options: SubmissionOutboxRetryOptions = {},
    ) =>
      db
        .transaction(() => {
          const current = outboxById(id);
          if (!current || current.lockedBy !== workerId.trim())
            throw new Error("Outbox record is not claimed by this worker");
          const stamp = isoTimestamp(options.at);
          const delayMs = boundedInteger(options.baseDelayMs, 5_000, 1_000, 86_400_000);
          const nextAttemptAt = new Date(
            new Date(stamp).getTime() + delayMs,
          ).toISOString();
          db.prepare(
            `UPDATE submission_outbox
             SET status='RETRY_SCHEDULED', request_json=COALESCE(?, request_json),
                 response_json=COALESCE(?, response_json), last_error=?, next_attempt_at=?,
                 locked_at=NULL, locked_by=NULL, lock_expires_at=NULL,
                 status_changed_at=?, updated_at=?
             WHERE id=?`,
          ).run(
            options.request ? stableJson(options.request) : null,
            options.response ? stableJson(options.response) : null,
            error.trim(),
            nextAttemptAt,
            stamp,
            stamp,
            id,
          );
          return outboxById(id)!;
        })
        .immediate(),
    markPermanentFailure: (
      id: string,
      workerId: string,
      error: string,
      evidence?: SubmissionOutboxAttemptEvidence,
    ) =>
      db
        .transaction(() => {
          const current = outboxById(id);
          if (!current) throw new Error("Outbox record not found");
          if (current.status === "PERMANENT_FAILURE") return current;
          if (current.lockedBy !== workerId.trim())
            throw new Error("Outbox record is not claimed by this worker");
          const stamp = now();
          db.prepare(
            `UPDATE submission_outbox
             SET status='PERMANENT_FAILURE', request_json=COALESCE(?, request_json),
                 response_json=COALESCE(?, response_json), last_error=?, next_attempt_at=NULL,
                 locked_at=NULL, locked_by=NULL, lock_expires_at=NULL,
                 completed_at=?, status_changed_at=?, updated_at=?
             WHERE id=?`,
          ).run(
            evidence?.request ? stableJson(evidence.request) : null,
            evidence?.response ? stableJson(evidence.response) : null,
            error.trim(),
            stamp,
            stamp,
            stamp,
            id,
          );
          return outboxById(id)!;
        })
        .immediate(),
  },

  audit: {
    list: () =>
      (
        db
          .prepare(
            "SELECT * FROM audit_events ORDER BY occurred_at DESC LIMIT 200",
          )
          .all() as Record<string, unknown>[]
      ).map(
        (row): AuditRecord => ({
          id: String(row.id),
          eventType: String(row.event_type),
          aggregateType: String(row.aggregate_type),
          aggregateId: String(row.aggregate_id),
          actorId: String(row.actor_id),
          objectHash: String(row.object_hash),
          metadata: JSON.parse(String(row.metadata_json)),
          occurredAt: String(row.occurred_at),
        }),
      ),
  },

  egs: {
    get: () =>
      db.prepare("SELECT * FROM egs_state WHERE id='egs_demo'").get() as Record<
        string,
        unknown
      >,
    updateOnboarding: (data: {
      environment?: string;
      csidRequestId: string;
      certificatePem: string;
      secretHash: string;
      privateKeyPath: string;
      certificateExpiresAt: string | null;
      certificateIssuedAt: string | null;
      certificateSerial: string | null;
      qualificationStatus: string;
      csidStatus: string;
    }) =>
      db
        .transaction(() => {
          db.prepare(
            `UPDATE egs_state SET
              environment=COALESCE(?, environment),
              csid_request_id=?, certificate_pem=?, secret_hash=?,
              private_key_path=?, certificate_expires_at=?,
              certificate_issued_at=?, certificate_serial=?,
              qualification_status=?, csid_status=?, updated_at=?
            WHERE id='egs_demo'`,
          ).run(
            data.environment ?? null,
            data.csidRequestId,
            data.certificatePem,
            data.secretHash,
            data.privateKeyPath,
            data.certificateExpiresAt,
            data.certificateIssuedAt,
            data.certificateSerial,
            data.qualificationStatus,
            data.csidStatus,
            now(),
          );
          audit("EGS_ONBOARDING_UPDATED", "EGS", "egs_demo", {
            environment: data.environment,
            qualificationStatus: data.qualificationStatus,
            csidStatus: data.csidStatus,
            certificateSerial: data.certificateSerial,
          });
          return repository.egs.get();
        })
        .immediate(),
  },

  organisation: {
    get: currentOrganisation,
    update: (value: Party) =>
      db
        .transaction(() => {
          const immutableCount = (
            db
              .prepare(
                "SELECT COUNT(*) count FROM invoices WHERE immutable_at IS NOT NULL",
              )
              .get() as { count: number }
          ).count;
          const current = currentOrganisation();
          if (
            immutableCount > 0 &&
            (value.vatNumber !== current.vatNumber ||
              value.additionalIdType !== current.additionalIdType ||
              value.additionalId !== current.additionalId)
          ) {
            throw new DomainError(
              "VAT and legal registration identifiers are locked after the first issuance",
              409,
            );
          }
          db.prepare(
            "INSERT INTO workspace_metadata (key,value,updated_at) VALUES ('seller_profile',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
          ).run(JSON.stringify(value), now());
          audit("ORGANISATION_UPDATED", "ORGANISATION", "seller", value);
          return currentOrganisation();
        })
        .immediate(),
  },
};

export function workspaceSnapshot() {
  const egs = repository.egs.get();
  const publicEgs: EgsState = {
    id: String(egs.id),
    environment: String(egs.environment),
    qualification_status: String(egs.qualification_status),
    last_counter: Number(egs.last_counter),
    last_invoice_hash: String(egs.last_invoice_hash),
    csid_status: String(egs.csid_status),
    certificate_expires_at: egs.certificate_expires_at
      ? String(egs.certificate_expires_at)
      : null,
    updated_at: String(egs.updated_at),
  };
  return {
    customers: repository.customers.list(),
    items: repository.items.list(),
    quotations: repository.quotations.list(),
    invoices: repository.invoices
      .list()
      .map(({ archivedXml, signedXml, clearedInvoice, ...invoice }) => invoice),
    payments: repository.payments.list(),
    audit: repository.audit.list(),
    egs: publicEgs,
    organisation: repository.organisation.get(),
  };
}

export default db;
