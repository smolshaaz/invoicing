"use client";

import Link from "next/link";
import {
  ArrowRight,
  FileText,
  Plus,
  QrCode,
  ReceiptText,
  ShieldCheck,
} from "@/lib/icons";
import { StatusPill } from "@/components/app-shell";
import { useProduct } from "@/components/product-context";
import { isPostedStatus, signedFiscalAmount } from "@/lib/calculations";
import { money, shortDate } from "@/lib/format";

export default function DashboardPage() {
  const { data, loading } = useProduct();

  if (loading || !data) {
    return (
      <div className="page">
        <div className="skeleton large-skeleton" />
      </div>
    );
  }

  const openQuotations = data.quotations.filter((q) =>
    ["DRAFT", "SENT", "ACCEPTED"].includes(q.status),
  );
  const postedInvoices = data.invoices.filter((i) => isPostedStatus(i.status));
  const billedTotal = postedInvoices.reduce(
    (sum, inv) => sum + signedFiscalAmount(inv.documentType, inv.total),
    0,
  );
  const outputVat = postedInvoices.reduce(
    (sum, inv) => sum + signedFiscalAmount(inv.documentType, inv.vatTotal),
    0,
  );
  const openReceivables = postedInvoices
    .filter((inv) => inv.documentType !== "CREDIT_NOTE")
    .reduce(
      (sum, inv) =>
        sum + Math.max(0, inv.total - inv.paidAmount - inv.badDebtAmount),
      0,
    );

  const zatcaConnected =
    data.egs.csid_status !== "NOT_CONNECTED" &&
    data.egs.csid_status !== "REVOKED";

  const drafts = [
    ...data.invoices
      .filter((i) => i.status === "DRAFT")
      .map((i) => ({
        id: i.id,
        kind: "Invoice draft",
        number: i.number,
        customer: i.customer.name,
        total: i.total,
        href: `/invoices/edit?id=${encodeURIComponent(i.id)}`,
        updatedAt: i.updatedAt,
      })),
    ...data.quotations
      .filter((q) => q.status === "DRAFT")
      .map((q) => ({
        id: q.id,
        kind: "Quotation draft",
        number: q.number,
        customer: q.customer.name,
        total: q.total,
        href: `/quotations/edit?id=${encodeURIComponent(q.id)}`,
        updatedAt: q.updatedAt,
      })),
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <div className="page overview-page">
      <div className="page-header">
        <div>
          <h1>{data.organisation.name || "Invoicing"}</h1>
          <p>
            Bilingual Saudi quotations, ZATCA Phase 2 UBL 2.1 e-invoices, and
            live cryptographic QR verification.
          </p>
        </div>
        <div className="page-actions">
          <Link className="button secondary" href="/quotations/new">
            <Plus size={16} /> New quotation
          </Link>
          <Link className="button primary" href="/invoices/new">
            <Plus size={16} /> New invoice
          </Link>
        </div>
      </div>

      <section className="metric-strip" aria-label="Workspace metrics">
        <article>
          <span>Open quotations</span>
          <strong>{openQuotations.length}</strong>
          <small>
            {money(openQuotations.reduce((s, q) => s + q.total, 0))} quoted
          </small>
        </article>
        <article>
          <span>Issued invoices</span>
          <strong>{money(billedTotal)}</strong>
          <small>
            {postedInvoices.length} issued · {money(openReceivables)} unpaid
          </small>
        </article>
        <article>
          <span>Output VAT (15%)</span>
          <strong>{money(outputVat)}</strong>
          <small>Net across posted invoices &amp; notes</small>
        </article>
        <article>
          <span>ZATCA Phase 2</span>
          <strong>{zatcaConnected ? "Connected" : "Ready to test"}</strong>
          <small>
            <Link className="text-link" href="/compliance">
              {zatcaConnected
                ? `${data.egs.environment} · counter ${data.egs.last_counter}`
                : "1-click Developer Portal setup →"}
            </Link>
          </small>
        </article>
      </section>

      <section className="overview-cta-row">
        <Link className="overview-action-card" href="/quotations/new">
          <FileText size={22} aria-hidden="true" />
          <span>
            <strong>Create quotation</strong>
            <small>Bilingual A4 quote with optional VAT &amp; 1-click conversion</small>
          </span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <Link className="overview-action-card" href="/invoices/new">
          <ReceiptText size={22} aria-hidden="true" />
          <span>
            <strong>Issue tax invoice</strong>
            <small>Standard B2B clearance or Simplified B2C with 9-tag QR</small>
          </span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <Link className="overview-action-card" href="/compliance">
          <ShieldCheck size={22} aria-hidden="true" />
          <span>
            <strong>Test ZATCA Phase 2 live</strong>
            <small>Onboard to Developer Portal &amp; verify all 6 XML profiles</small>
          </span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
      </section>

      <div className="overview-grid">
        <section className="panel register-panel flush">
          <div className="register-toolbar">
            <strong>Recent quotations</strong>
            <Link className="text-link" href="/quotations">
              All quotations <ArrowRight size={15} />
            </Link>
          </div>
          {data.quotations.length ? (
            <div className="table-scroll">
              <table>
                <tbody>
                  {data.quotations.slice(0, 5).map((q) => (
                    <tr key={q.id}>
                      <td>
                        <Link
                          className="text-link"
                          href={`/quotations/view?id=${encodeURIComponent(q.id)}`}
                        >
                          <strong>{q.number}</strong>
                        </Link>
                        <small>{q.customer.name}</small>
                      </td>
                      <td>{shortDate(q.issueDate)}</td>
                      <td>
                        <StatusPill status={q.status} />
                      </td>
                      <td className="numeric">
                        <strong>{money(q.total)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">
              <p>No quotations yet.</p>
              <Link className="button secondary" href="/quotations/new">
                Create quotation
              </Link>
            </div>
          )}
        </section>

        <section className="panel register-panel flush">
          <div className="register-toolbar">
            <strong>Recent invoices</strong>
            <Link className="text-link" href="/invoices">
              All invoices <ArrowRight size={15} />
            </Link>
          </div>
          {data.invoices.length ? (
            <div className="table-scroll">
              <table>
                <tbody>
                  {data.invoices.slice(0, 5).map((inv) => (
                    <tr key={inv.id}>
                      <td>
                        <Link
                          className="text-link"
                          href={
                            inv.status === "DRAFT"
                              ? `/invoices/edit?id=${encodeURIComponent(inv.id)}`
                              : `/invoices/view?id=${encodeURIComponent(inv.id)}`
                          }
                        >
                          <strong>{inv.number}</strong>
                        </Link>
                        <small>
                          {inv.customer.name}
                          {inv.qrBase64 ? " · QR stamped" : ""}
                        </small>
                      </td>
                      <td>{shortDate(inv.issueDate)}</td>
                      <td>
                        <StatusPill status={inv.status} />
                      </td>
                      <td className="numeric">
                        <strong>{money(inv.total)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">
              <p>No invoices yet.</p>
              <Link className="button secondary" href="/invoices/new">
                Create invoice
              </Link>
            </div>
          )}
        </section>
      </div>

      {drafts.length > 0 && (
        <section className="panel register-panel flush">
          <div className="register-toolbar">
            <strong>Continue drafts ({drafts.length})</strong>
            <span className="muted">Editable until issued</span>
          </div>
          <div className="table-scroll">
            <table>
              <tbody>
                {drafts.slice(0, 4).map((draft) => (
                  <tr key={draft.id}>
                    <td>
                      <Link className="text-link" href={draft.href}>
                        <strong>{draft.number}</strong>
                      </Link>
                      <small>{draft.kind}</small>
                    </td>
                    <td>{draft.customer}</td>
                    <td className="numeric">
                      <strong>{money(draft.total)}</strong>
                    </td>
                    <td className="numeric">
                      <Link className="text-link" href={draft.href}>
                        Continue <ArrowRight size={14} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
