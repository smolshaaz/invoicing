"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Fingerprint,
  LockKeyhole,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  TriangleAlert,
} from "@/lib/icons";
import { PageHeader } from "@/components/app-shell";
import { useProduct } from "@/components/product-context";
import { isDemoMode, isStaticExport } from "@/lib/demo-mode";
import { browserWorkspaceFetch } from "@/lib/browser-store";
import type { Party } from "@/lib/types";

const officialLinks = {
  onboarding:
    "https://zatca.gov.sa/en/E-Invoicing/Introduction/Guidelines/Documents/E-invoicing-Detailed-Technical-Guideline.pdf",
  portal:
    "https://zatca.gov.sa/en/E-Invoicing/Introduction/Pages/default.aspx",
  specifications:
    "https://www.zatca.gov.sa/en/E-Invoicing/SystemsDevelopers/Pages/E-Invoice-specifications.aspx",
} as const;

type EnvironmentChoice = "developer-portal" | "simulation" | "production";

interface ComplianceCheckRow {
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

interface ConnectionSummary {
  connected: boolean;
  environment: EnvironmentChoice | null;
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
  complianceChecks: ComplianceCheckRow[];
  onboardedAt: string | null;
}

interface SmokeTestOutput {
  ok: boolean;
  invoiceNumber: string;
  kind: "STANDARD" | "SIMPLIFIED";
  uuid: string;
  submission: {
    environment: EnvironmentChoice;
    endpoint: string;
    httpStatus: number;
    validationStatus: string;
    clearanceStatus: string | null;
    reportingStatus: string | null;
    invoiceHash: string;
    qrBase64: string;
    qrSource: "ZATCA_CLEARED" | "EGS_PHASE2_SIGNED";
    qrImageSource: string;
    qrTags: Array<{ tag: number; byteLength: number; preview: string }>;
    errors: Array<{ code?: string; message: string }>;
    warnings: Array<{ code?: string; message: string }>;
    note?: string;
  };
}

const QR_TAG_LABELS: Record<number, string> = {
  1: "Seller Name",
  2: "Seller VAT Number",
  3: "Timestamp",
  4: "Invoice Total (incl. VAT)",
  5: "VAT Total",
  6: "Canonical XML SHA-256 Hash",
  7: "ECDSA Signature",
  8: "ECDSA Public Key (SPKI DER)",
  9: "ZATCA CA Stamp Signature",
};

function hasCompleteOrganisation(organisation: Party | undefined) {
  const address = organisation?.address;
  return Boolean(
    organisation?.name?.trim() &&
      organisation.nameAr?.trim() &&
      organisation.vatNumber?.match(/^3\d{13}3$/) &&
      organisation.additionalIdType &&
      organisation.additionalId?.trim() &&
      organisation.email?.trim() &&
      address?.street?.trim() &&
      address.buildingNumber?.trim() &&
      address.district?.trim() &&
      address.city?.trim() &&
      address.postalCode?.trim() &&
      address.countryCode === "SA",
  );
}

function OfficialLink({ href, children }: { href: string; children: string }) {
  return (
    <a className="setup-step-link" href={href} target="_blank" rel="noreferrer">
      {children}
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );
}

export default function CompliancePage() {
  const { data, loading, refresh } = useProduct();
  const organisationReady = hasCompleteOrganisation(data?.organisation);
  const issuedInvoices =
    data?.invoices.filter((invoice) => invoice.immutableAt) || [];

  const [summary, setSummary] = useState<ConnectionSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [environment, setEnvironment] =
    useState<EnvironmentChoice>("developer-portal");
  const [otp, setOtp] = useState("123345");
  const [useSandboxTestVat, setUseSandboxTestVat] = useState(true);
  const [onboarding, setOnboarding] = useState(false);
  const [smokeTesting, setSmokeTesting] = useState<
    "STANDARD" | "SIMPLIFIED" | null
  >(null);
  const [smokeResult, setSmokeResult] = useState<SmokeTestOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    try {
      if (isStaticExport()) {
        const json = await browserWorkspaceFetch<ConnectionSummary>(
          "/api/compliance/onboard",
        );
        setSummary(json);
        return;
      }
      const res = await fetch("/api/compliance/onboard", { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as ConnectionSummary;
        setSummary(json);
      }
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const handleEnvironmentChange = (next: EnvironmentChoice) => {
    setEnvironment(next);
    setError(null);
    if (next === "developer-portal") {
      setOtp("123345");
    } else if (otp === "123345") {
      setOtp("");
    }
  };

  const runOnboarding = async (event: React.FormEvent) => {
    event.preventDefault();
    setOnboarding(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        environment,
        otp: otp.trim(),
        useSandboxTestVat:
          environment === "developer-portal" ? useSandboxTestVat : false,
      };
      let json: {
        ok?: boolean;
        error?: string;
        summary?: ConnectionSummary;
        complianceChecks?: ComplianceCheckRow[];
      };

      if (isStaticExport()) {
        json = await browserWorkspaceFetch("/api/compliance/onboard", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      } else {
        const res = await fetch("/api/compliance/onboard", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        json = await res.json();
        if (!res.ok && !json.summary) {
          throw new Error(json.error || `Onboarding failed (HTTP ${res.status})`);
        }
      }

      if (json.summary) setSummary(json.summary);
      await refresh();
      if (json.ok) {
        setNotice(
          isStaticExport()
            ? `Verified all ${json.complianceChecks?.length ?? 6}/6 ZATCA UBL 2.1 profiles locally in your browser (XML structure, EN16931/BR-KSA rules, SHA-256 hash, and TLV QR).`
            : `Connected to ZATCA ${environment}: Compliance CSID issued, ${json.complianceChecks?.length ?? 6}/6 invoice compliance checks passed, and Production CSID issued.`,
        );
      } else {
        setError(
          "One or more compliance checks failed. Review the table below.",
        );
      }
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "ZATCA onboarding failed.",
      );
    } finally {
      setOnboarding(false);
    }
  };

  const runSmokeTest = async (kind: "STANDARD" | "SIMPLIFIED") => {
    setSmokeTesting(kind);
    setError(null);
    try {
      if (isStaticExport()) {
        const json = await browserWorkspaceFetch<SmokeTestOutput>(
          "/api/compliance/submit",
          {
            method: "POST",
            body: JSON.stringify({ mode: "smoke-test", kind }),
          },
        );
        setSmokeResult(json);
        return;
      }
      const res = await fetch("/api/compliance/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "smoke-test", kind }),
      });
      const json = await res.json();
      if (!res.ok && !json.submission) {
        throw new Error(json.error || `Live test failed (HTTP ${res.status})`);
      }
      setSmokeResult(json as SmokeTestOutput);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Live ZATCA test failed.",
      );
    } finally {
      setSmokeTesting(null);
    }
  };

  const isConnected = Boolean(summary?.connected);
  const canRunLiveTest = isConnected || isDemoMode();
  const allChecksPassed =
    Boolean(summary?.hasComplianceCsid) &&
    summary!.complianceChecksPassed === summary!.complianceChecksTotal &&
    summary!.complianceChecksTotal > 0;
  const canOnboardSelectedEnv =
    environment === "developer-portal" || organisationReady;

  return (
    <div className="page zatca-setup-page">
      <PageHeader
        title="ZATCA Phase 2 setup"
        description="Onboard this device, verify all 6 ZATCA invoice profiles, and test live Clearance, Reporting, and Phase 2 QR codes."
      />

      {isStaticExport() && (
        <div className="info-strip warning" role="note">
          <TriangleAlert size={19} />
          <span>
            <strong>Static GitHub Pages sandbox mode.</strong> UBL 2.1 XML
            generation, 6-profile BR-KSA validation, SHA-256 hashing, scannable
            TLV QR codes, and bilingual A4 PDFs run 100% locally in your
            browser. Live HTTP calls to{" "}
            <code>gw-fatoora.zatca.gov.sa</code> require running the included
            Node.js server (<code>npm run dev</code> / self-hosted) because
            ZATCA&apos;s gateway blocks browser CORS requests (HTTP 403).
          </span>
        </div>
      )}

      <section className="zatca-status-strip" aria-labelledby="zatca-status">
        <span className="zatca-status-icon" aria-hidden="true">
          {isConnected ? <ShieldCheck size={21} /> : <LockKeyhole size={21} />}
        </span>
        <div className="zatca-status-copy">
          <span>
            {summary?.environment === "production"
              ? "Live production ZATCA"
              : summary?.environment === "simulation"
                ? "ZATCA Simulation"
                : summary?.environment === "developer-portal"
                  ? "ZATCA Developer Portal Sandbox (live API, no taxpayer account needed)"
                  : "ZATCA Phase 2 connection"}
          </span>
          <h2 id="zatca-status">
            {summaryLoading
              ? "Checking ZATCA connection…"
              : isConnected
                ? `Connected (${summary?.environment}) · VAT ${summary?.vatNumber}`
                : "ZATCA is not connected yet"}
          </h2>
          <p>
            {isConnected
              ? `Certificate serial ${summary?.certificateSerial ?? "—"} · ${summary?.complianceChecksPassed}/${summary?.complianceChecksTotal} compliance checks passed · Production CSID ${summary?.hasProductionCsid ? "issued" : "pending"}.`
              : "You can test the full ZATCA Phase 2 onboarding, XML signing, 9-tag QR code, Clearance, and Reporting right now using ZATCA's public Developer Portal Sandbox without a ZATCA account."}
          </p>
        </div>
        <div className="zatca-status-actions">
          <Link className="button secondary" href="/organisation">
            Company details
          </Link>
        </div>
      </section>

      {error && (
        <div className="inline-alert error" role="alert">
          <TriangleAlert size={18} />
          {error}
        </div>
      )}
      {notice && (
        <div className="inline-alert success" role="status">
          <CheckCircle2 size={18} />
          {notice}
        </div>
      )}

      <ol
        data-help="compliance-setup"
        className="setup-step-list"
        aria-label="ZATCA setup steps"
      >
        <li className="setup-step">
          <span className="setup-step-number" aria-hidden="true">
            1
          </span>
          <div className="setup-step-copy">
            <h2>Check company details</h2>
            <p>
              Legal Arabic & English names, 15-digit Saudi VAT number, CR
              number, email, and Saudi national address (4-digit building
              number, 5-digit postal code). Required for Simulation &amp;
              Production; optional when testing with ZATCA&apos;s public sandbox
              test VAT.
            </p>
          </div>
          <div className="setup-step-side">
            <span
              className={`setup-step-state ${
                loading ? "checking" : organisationReady ? "ready" : "waiting"
              }`}
            >
              {loading
                ? "Checking"
                : organisationReady
                  ? "Ready"
                  : "Needs attention"}
            </span>
            <Link className="setup-step-link" href="/organisation">
              Review details
            </Link>
          </div>
        </li>

        <li className="setup-step">
          <span className="setup-step-number" aria-hidden="true">
            2
          </span>
          <div className="setup-step-copy">
            <h2>Generate EGS key, CSR &amp; connect to ZATCA</h2>
            <p>
              Generates an ECDSA <code>secp256k1</code> keypair and ZATCA
              PKCS#10 CSR in Node.js (no Java SDK needed), exchanges your OTP
              for a Compliance CSID, runs all 6 compliance check invoices, and
              requests your Production CSID.
            </p>
            <form
              onSubmit={runOnboarding}
              style={{
                marginTop: "14px",
                display: "grid",
                gap: "10px",
                maxWidth: "560px",
              }}
            >
              <label style={{ display: "grid", gap: "4px", fontSize: "0.9rem" }}>
                <span>Target ZATCA environment</span>
                <select
                  value={environment}
                  onChange={(e) =>
                    handleEnvironmentChange(e.target.value as EnvironmentChoice)
                  }
                  disabled={onboarding}
                  style={{ padding: "8px 10px" }}
                >
                  <option value="developer-portal">
                    Developer Portal Sandbox — No ZATCA account needed (OTP 123345)
                  </option>
                  <option value="simulation">
                    Simulation (Pre-Production) — Requires FATOORA Portal OTP
                  </option>
                  <option value="production">
                    Production (Live Legal Invoices) — Requires FATOORA Portal OTP
                  </option>
                </select>
              </label>

              {environment === "developer-portal" && (
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    fontSize: "0.88rem",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={useSandboxTestVat}
                    onChange={(e) => setUseSandboxTestVat(e.target.checked)}
                    disabled={onboarding}
                  />
                  <span>
                    Use ZATCA sandbox test VAT (<code>399999999900003</code>) so
                    live Clearance &amp; Reporting endpoints also accept test
                    submissions
                  </span>
                </label>
              )}

              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <input
                  name="otp"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  placeholder={
                    environment === "developer-portal"
                      ? "123345 (Developer Portal OTP)"
                      : "Enter 6-digit FATOORA Portal OTP"
                  }
                  required
                  disabled={onboarding}
                  style={{ flex: 1, padding: "8px 10px" }}
                />
                <button
                  type="submit"
                  className="button primary"
                  disabled={onboarding || !canOnboardSelectedEnv}
                >
                  <RefreshCw size={15} />
                  {onboarding
                    ? "Running 4-step onboarding…"
                    : isConnected
                      ? "Re-onboard device"
                      : "Connect & run checks"}
                </button>
              </div>

              {!canOnboardSelectedEnv && (
                <p style={{ color: "var(--color-danger-text)", margin: 0 }}>
                  <TriangleAlert
                    size={14}
                    style={{
                      display: "inline",
                      verticalAlign: "text-bottom",
                      marginRight: "4px",
                    }}
                  />
                  Complete Step 1 (Company details) before onboarding to{" "}
                  {environment}.
                </p>
              )}
            </form>
          </div>
          <div className="setup-step-side">
            <span
              className={`setup-step-state ${
                summary?.hasComplianceCsid ? "ready" : "waiting"
              }`}
            >
              {summary?.hasComplianceCsid ? "CSID issued" : "Not connected"}
            </span>
            <OfficialLink href={officialLinks.portal}>
              FATOORA Portal
            </OfficialLink>
          </div>
        </li>

        <li className="setup-step">
          <span className="setup-step-number" aria-hidden="true">
            3
          </span>
          <div className="setup-step-copy">
            <h2>Official ZATCA compliance checks (6 document types)</h2>
            <p>
              Every EGS must pass Standard &amp; Simplified Tax Invoice (388),
              Credit Note (381), and Debit Note (383) validation against
              ZATCA&apos;s live XSD, EN16931, BR-KSA, XAdES-BES, and Phase 2 QR
              validator.
            </p>
            {summary?.complianceChecks && summary.complianceChecks.length > 0 && (
              <div className="table-scroll" style={{ marginTop: "12px" }}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Profile</th>
                      <th scope="col">HTTP</th>
                      <th scope="col">ZATCA Status</th>
                      <th scope="col">QR Tags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.complianceChecks.map((check) => (
                      <tr key={check.profile}>
                        <td>{check.profile}</td>
                        <td>{check.httpStatus}</td>
                        <td>
                          <span
                            className={`status-pill ${
                              check.passed ? "cleared" : "rejected"
                            }`}
                          >
                            {check.clearanceStatus ??
                              check.reportingStatus ??
                              check.validationStatus}
                          </span>
                        </td>
                        <td>{check.qrTagCount} tags</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="setup-step-side">
            <span
              className={`setup-step-state ${
                allChecksPassed
                  ? "ready"
                  : summary?.hasComplianceCsid
                    ? "waiting"
                    : "locked"
              }`}
            >
              {allChecksPassed
                ? `${summary?.complianceChecksPassed}/${summary?.complianceChecksTotal} Passed`
                : "Pending"}
            </span>
            <OfficialLink href={officialLinks.specifications}>
              ZATCA Specs
            </OfficialLink>
          </div>
        </li>

        <li className="setup-step">
          <span className="setup-step-number" aria-hidden="true">
            4
          </span>
          <div className="setup-step-copy">
            <h2>Production CSID &amp; live Clearance / Reporting test</h2>
            <p>
              Test real ZATCA Phase 2 submission right now: Standard B2B
              invoices go through Clearance and return ZATCA&apos;s stamped QR;
              Simplified B2C invoices are signed locally with a 9-tag Phase 2 QR
              and submitted to Reporting.
            </p>
            <div
              style={{
                display: "flex",
                gap: "8px",
                flexWrap: "wrap",
                marginTop: "12px",
              }}
            >
              <button
                type="button"
                className="button primary"
                disabled={!canRunLiveTest || smokeTesting !== null}
                onClick={() => void runSmokeTest("STANDARD")}
              >
                <Send size={15} />
                {smokeTesting === "STANDARD"
                  ? "Clearing with ZATCA…"
                  : "Test Standard Clearance (B2B)"}
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={!canRunLiveTest || smokeTesting !== null}
                onClick={() => void runSmokeTest("SIMPLIFIED")}
              >
                <QrCode size={15} />
                {smokeTesting === "SIMPLIFIED"
                  ? "Reporting to ZATCA…"
                  : "Test Simplified Reporting (B2C)"}
              </button>
            </div>

            {smokeResult && (
              <div
                style={{
                  marginTop: "16px",
                  padding: "14px",
                  borderRadius: "10px",
                  border: "1px solid var(--border)",
                  background: "var(--surface-subtle, rgba(0,0,0,0.02))",
                  display: "grid",
                  gap: "12px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    gap: "16px",
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={smokeResult.submission.qrImageSource}
                    alt="Verified ZATCA Phase 2 QR code"
                    style={{
                      width: "120px",
                      height: "120px",
                      border: "1px solid var(--border)",
                      borderRadius: "6px",
                      background: "#fff",
                    }}
                  />
                  <div style={{ flex: 1, minWidth: "220px", display: "grid", gap: "4px" }}>
                    <strong>
                      {smokeResult.kind === "STANDARD"
                        ? "Standard Clearance Result"
                        : "Simplified Reporting Result"}{" "}
                      · {smokeResult.invoiceNumber}
                    </strong>
                    <span style={{ fontSize: "0.86rem" }}>
                      Endpoint: <code>{smokeResult.submission.endpoint}</code> ·
                      HTTP {smokeResult.submission.httpStatus} ·{" "}
                      <strong>
                        {smokeResult.submission.clearanceStatus ??
                          smokeResult.submission.reportingStatus ??
                          smokeResult.submission.validationStatus}
                      </strong>{" "}
                      ({smokeResult.submission.validationStatus})
                    </span>
                    <span style={{ fontSize: "0.82rem", wordBreak: "break-all" }}>
                      Canonical Hash:{" "}
                      <code>{smokeResult.submission.invoiceHash}</code>
                    </span>
                    <span style={{ fontSize: "0.82rem" }}>
                      QR Source: <code>{smokeResult.submission.qrSource}</code>{" "}
                      ({smokeResult.submission.qrBase64.length} chars,{" "}
                      {smokeResult.submission.qrTags.length} TLV tags)
                    </span>
                    {smokeResult.submission.note && (
                      <p style={{ margin: "4px 0 0", fontSize: "0.82rem" }}>
                        {smokeResult.submission.note}
                      </p>
                    )}
                    {smokeResult.submission.errors.length > 0 && (
                      <p
                        style={{
                          margin: "4px 0 0",
                          fontSize: "0.82rem",
                          color: "var(--color-danger-text)",
                        }}
                      >
                        Errors:{" "}
                        {smokeResult.submission.errors
                          .map((e) => `${e.code ?? ""} ${e.message}`)
                          .join("; ")}
                      </p>
                    )}
                    {smokeResult.submission.warnings.length > 0 && (
                      <p style={{ margin: "4px 0 0", fontSize: "0.82rem" }}>
                        Warnings:{" "}
                        {smokeResult.submission.warnings
                          .map((w) => `${w.code ?? ""} ${w.message}`)
                          .join("; ")}
                      </p>
                    )}
                  </div>
                </div>
                <details>
                  <summary style={{ cursor: "pointer", fontSize: "0.85rem" }}>
                    Inspect decoded ZATCA TLV QR tags (
                    {smokeResult.submission.qrTags.length})
                  </summary>
                  <div className="table-scroll" style={{ marginTop: "8px" }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Tag</th>
                          <th>Field</th>
                          <th>Bytes</th>
                          <th>Value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {smokeResult.submission.qrTags.map((item) => (
                          <tr key={item.tag}>
                            <td>{item.tag}</td>
                            <td>{QR_TAG_LABELS[item.tag] ?? `Tag ${item.tag}`}</td>
                            <td>{item.byteLength}</td>
                            <td>
                              <code style={{ wordBreak: "break-all" }}>
                                {item.preview}
                              </code>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </div>
            )}
          </div>
          <div className="setup-step-side">
            <span
              className={`setup-step-state ${
                summary?.hasProductionCsid ? "ready" : "locked"
              }`}
            >
              {summary?.hasProductionCsid ? "PCSID ready" : "Locked"}
            </span>
            <OfficialLink href={officialLinks.onboarding}>
              Technical Guide
            </OfficialLink>
          </div>
        </li>
      </ol>

      <section
        className="sandbox-available"
        aria-labelledby="sandbox-available"
      >
        <div className="sandbox-available-heading">
          <span aria-hidden="true">
            <ShieldCheck size={20} />
          </span>
          <div>
            <h2 id="sandbox-available">What is now working in pure Node.js</h2>
            <p>
              Zero external Java SDK JAR required — works directly against
              ZATCA&apos;s live APIs.
            </p>
          </div>
        </div>
        <div className="sandbox-capability-list">
          {[
            "ECDSA secp256k1 CSR generation",
            "UBL 2.1 XML & C14N 1.1 canonical hash",
            "XAdES-BES cryptographic stamping",
            "Phase 1 (5-tag) & Phase 2 (9-tag) TLV QR",
            "Scannable vector QR on web & PDF",
            "Live Developer Portal / Simulation / Production API",
          ].map((label) => (
            <span key={label}>
              <Check size={15} aria-hidden="true" />
              {label}
            </span>
          ))}
        </div>
      </section>

      <details className="technical-evidence">
        <summary>
          <span>Issued invoice evidence</span>
          <small>
            {issuedInvoices.length}{" "}
            {issuedInvoices.length === 1 ? "record" : "records"}
            {data?.egs.last_counter
              ? ` · counter ${data.egs.last_counter}`
              : ""}
          </small>
        </summary>
        <div className="technical-evidence-body">
          {loading ? (
            <div className="skeleton table-skeleton" />
          ) : issuedInvoices.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Document</th>
                    <th scope="col">Counter</th>
                    <th scope="col">UUID</th>
                    <th scope="col">Canonical Hash</th>
                    <th scope="col">QR</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {issuedInvoices.map((invoice) => (
                    <tr key={invoice.id}>
                      <td>
                        <Link
                          className="text-link"
                          href={`/invoices/view?id=${encodeURIComponent(invoice.id)}`}
                        >
                          {invoice.number}
                        </Link>
                      </td>
                      <td>{invoice.counter ?? "—"}</td>
                      <td>
                        <code>
                          {invoice.uuid ? `${invoice.uuid.slice(0, 18)}…` : "—"}
                        </code>
                      </td>
                      <td>
                        <code>
                          {invoice.officialHash
                            ? `${invoice.officialHash.slice(0, 18)}…`
                            : invoice.xmlHash
                              ? `${invoice.xmlHash.slice(0, 18)}…`
                              : "—"}
                        </code>
                      </td>
                      <td>{invoice.qrBase64 ? `${invoice.qrBase64.length}c` : "—"}</td>
                      <td>
                        <span className="status-pill">{invoice.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">
              <Fingerprint size={30} aria-hidden="true" />
              <h3>No issued records yet</h3>
              <p>Create an invoice to generate signed XML and a ZATCA QR code.</p>
              <Link className="button secondary" href="/invoices/new">
                Create an invoice
              </Link>
            </div>
          )}
        </div>
      </details>

      {summary?.environment !== "production" && (
        <div className="info-strip warning zatca-live-warning">
          <TriangleAlert size={19} aria-hidden="true" />
          <span>
            <strong>Sandbox / Simulation mode active.</strong> Invoices
            submitted to ZATCA&apos;s Developer Portal or Simulation endpoints
            verify full technical compliance but have no legal tax standing.
            Switch to <strong>Production</strong> with your taxpayer FATOORA
            Portal OTP before issuing legal invoices.
          </span>
        </div>
      )}
    </div>
  );
}
