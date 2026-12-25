-- Standalone Saudi Quotation & ZATCA Phase 2 E-Invoicing Schema
-- Mirrors lib/db.ts (SQLite / libSQL / Turso)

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
