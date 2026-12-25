"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import {
  ArrowLeft,
  Building2,
  FileText,
  Plus,
  ReceiptText,
  TriangleAlert,
  Users,
} from "@/lib/icons";
import { StatusPill } from "@/components/app-shell";
import { useProduct } from "@/components/product-context";
import { CustomerQuickEdit } from "@/components/customer-quick-create";
import { formatPartyLines } from "@/lib/document-layout";
import { money, shortDate } from "@/lib/format";

function CustomerProfileContent() {
  const params = useSearchParams();
  const id = params.get("id") || "";
  const router = useRouter();
  const { data, loading, error, refresh } = useProduct();

  if (loading) {
    return (
      <div className="page">
        <div className="skeleton large-skeleton" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="page">
        <div className="state-page error-state">
          <TriangleAlert size={28} />
          <h2>Workspace could not load</h2>
          <p>{error}</p>
          <button className="button primary" onClick={() => void refresh()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  const customer = data.customers.find((c) => c.id === id);

  if (!customer) {
    return (
      <div className="page">
        <div className="state-page error-state">
          <Users size={28} />
          <h2>Customer not found</h2>
          <Link className="button secondary" href="/customers">
            Return to customers
          </Link>
        </div>
      </div>
    );
  }

  const quotes = data.quotations.filter((q) => q.customerId === id);
  const invoices = data.invoices.filter((i) => i.customerId === id);
  const addressLines = formatPartyLines(customer, true);

  return (
    <div className="page">
      <div
        className="page-header"
        style={{
          borderBottom: "1px solid var(--border)",
          paddingBottom: "20px",
        }}
      >
        <div>
          <Link href="/customers" className="back-link">
            <ArrowLeft size={16} />
            Customers
          </Link>
          <div className="detail-title">
            <h1>{customer.name}</h1>
            <StatusPill status={customer.status} />
          </div>
          {customer.nameAr && (
            <p lang="ar" dir="rtl">
              {customer.nameAr}
            </p>
          )}
        </div>
        <div className="page-actions">
          <Link
            className="button secondary"
            href={`/quotations/new?customer=${encodeURIComponent(customer.id)}`}
          >
            <Plus size={15} /> Quote
          </Link>
          <Link
            className="button primary"
            href={`/invoices/new?customer=${encodeURIComponent(customer.id)}`}
          >
            <Plus size={15} /> Invoice
          </Link>
          <CustomerQuickEdit customer={customer} />
        </div>
      </div>

      <section className="metric-strip">
        <article>
          <span>VAT classification</span>
          <strong>
            {customer.vatNumber ? "B2B Standard" : "B2C Simplified"}
          </strong>
          <small>{customer.vatNumber || "Non VAT-registered"}</small>
        </article>
        <article>
          <span>Quotations</span>
          <strong>{quotes.length}</strong>
          <small>{money(quotes.reduce((s, q) => s + q.total, 0))} total</small>
        </article>
        <article>
          <span>Invoices</span>
          <strong>{invoices.length}</strong>
          <small>{money(customer.outstanding)} outstanding</small>
        </article>
      </section>

      <section className="panel" style={{ padding: "18px 20px" }}>
        <div
          className="section-title icon-title"
          style={{ marginBottom: "10px" }}
        >
          <Building2 size={18} />
          <div>
            <h2>Legal &amp; billing details</h2>
          </div>
        </div>
        {addressLines.length ? (
          <div style={{ display: "grid", gap: "4px", color: "var(--muted)" }}>
            {addressLines.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </div>
        ) : (
          <p className="muted">No address or tax IDs saved yet.</p>
        )}
      </section>

      <div className="overview-grid">
        <section className="panel register-panel flush">
          <div className="register-toolbar">
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <FileText size={18} />
              <strong>Quotations ({quotes.length})</strong>
            </div>
          </div>
          {quotes.length > 0 ? (
            <div className="table-scroll">
              <table>
                <tbody>
                  {quotes.map((q) => (
                    <tr
                      key={q.id}
                      onClick={() =>
                        router.push(
                          `/quotations/view?id=${encodeURIComponent(q.id)}`,
                        )
                      }
                      style={{ cursor: "pointer" }}
                      className="hover-row"
                    >
                      <td>
                        <strong>{q.number}</strong>
                        <small>{shortDate(q.issueDate)}</small>
                      </td>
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
            <div className="empty-state" style={{ padding: "28px 0" }}>
              <p className="muted">No quotations for this customer.</p>
            </div>
          )}
        </section>

        <section className="panel register-panel flush">
          <div className="register-toolbar">
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <ReceiptText size={18} />
              <strong>Invoices ({invoices.length})</strong>
            </div>
          </div>
          {invoices.length > 0 ? (
            <div className="table-scroll">
              <table>
                <tbody>
                  {invoices.map((i) => (
                    <tr
                      key={i.id}
                      onClick={() =>
                        router.push(
                          `/invoices/view?id=${encodeURIComponent(i.id)}`,
                        )
                      }
                      style={{ cursor: "pointer" }}
                      className="hover-row"
                    >
                      <td>
                        <strong>{i.number}</strong>
                        <small>{shortDate(i.issueDate)}</small>
                      </td>
                      <td>
                        <StatusPill status={i.status} />
                      </td>
                      <td className="numeric">
                        <strong>{money(i.total)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state" style={{ padding: "28px 0" }}>
              <p className="muted">No invoices for this customer.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default function CustomerProfilePage() {
  return (
    <Suspense
      fallback={
        <div className="page">
          <div className="skeleton large-skeleton" />
        </div>
      }
    >
      <CustomerProfileContent />
    </Suspense>
  );
}
