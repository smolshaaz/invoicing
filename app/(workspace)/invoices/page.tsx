"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Download,
  Plus,
  QrCode,
  ReceiptText,
  Search,
  TriangleAlert,
} from "@/lib/icons";
import { PageHeader, StatusPill } from "@/components/app-shell";
import { useProduct } from "@/components/product-context";
import { isPostedStatus, signedFiscalAmount } from "@/lib/calculations";
import { money, shortDate } from "@/lib/format";

type FilterStatus = "ALL" | "DRAFT" | "ISSUED" | "NOTES" | "UNPAID" | "PAID";

export default function InvoicesPage() {
  const { data, loading, error, refresh } = useProduct();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterStatus>("ALL");

  const rows = useMemo(() => {
    const all = data?.invoices || [];
    return all.filter((inv) => {
      const text = [
        inv.number,
        inv.customer.name,
        inv.customer.vatNumber,
        inv.kind,
        inv.documentType,
        inv.status,
        inv.paymentStatus,
        inv.issueDate,
        inv.total,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (!text.includes(query.toLowerCase())) return false;
      if (filter === "DRAFT") return inv.status === "DRAFT";
      if (filter === "ISSUED") return isPostedStatus(inv.status);
      if (filter === "NOTES") return inv.documentType !== "INVOICE";
      if (filter === "UNPAID")
        return (
          isPostedStatus(inv.status) &&
          inv.documentType !== "CREDIT_NOTE" &&
          inv.paymentStatus !== "PAID" &&
          inv.paymentStatus !== "WRITTEN_OFF"
        );
      if (filter === "PAID") return inv.paymentStatus === "PAID";
      return true;
    });
  }, [data, filter, query]);

  const exportCsv = () => {
    const header = [
      "Number",
      "Type",
      "Kind",
      "Customer",
      "Issue Date",
      "Due Date",
      "Subtotal (SAR)",
      "VAT (SAR)",
      "Total (SAR)",
      "Status",
      "Payment Status",
      "ZATCA UUID",
    ];
    const body = rows.map((inv) => [
      inv.number,
      inv.documentType,
      inv.kind,
      inv.customer.name,
      inv.issueDate,
      inv.dueDate || "",
      signedFiscalAmount(inv.documentType, inv.subtotal).toFixed(2),
      signedFiscalAmount(inv.documentType, inv.vatTotal).toFixed(2),
      signedFiscalAmount(inv.documentType, inv.total).toFixed(2),
      inv.status,
      inv.paymentStatus,
      inv.uuid || "",
    ]);
    const csv = [header, ...body]
      .map((line) =>
        line
          .map((cell) => `"${String(cell).replaceAll('"', '""')}"`)
          .join(","),
      )
      .join("\r\n");
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "invoices-register.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="page">
      <PageHeader
        title="Invoices"
        description="Standard (B2B) and Simplified (B2C) tax invoices, credit notes, debit notes, and ZATCA Phase 2 submissions."
        primaryHref="/invoices/new"
        primaryLabel="New invoice"
        secondary={
          <button
            type="button"
            className="button secondary"
            onClick={exportCsv}
            disabled={!rows.length}
          >
            <Download size={16} />
            Export CSV
          </button>
        }
      />

      {loading ? (
        <div className="skeleton large-skeleton" />
      ) : error ? (
        <div className="state-page error-state">
          <TriangleAlert size={28} />
          <h2>Invoices could not load</h2>
          <p>{error}</p>
          <button className="button primary" onClick={() => void refresh()}>
            Try again
          </button>
        </div>
      ) : (
        <section className="panel register-panel flush">
          <div className="register-toolbar">
            <div className="filter-tabs" aria-label="Filter invoices">
              {(
                [
                  ["ALL", "All"],
                  ["DRAFT", "Drafts"],
                  ["ISSUED", "Issued"],
                  ["UNPAID", "Unpaid"],
                  ["PAID", "Paid"],
                  ["NOTES", "Credit / Debit notes"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  aria-pressed={filter === value}
                  className={filter === value ? "active" : ""}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="compact-search">
              <Search size={16} />
              <span className="sr-only">Search invoices</span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search invoices"
              />
            </label>
          </div>

          {rows.length ? (
            <div className="quotation-register-list" role="list">
              {rows.map((inv) => {
                const href =
                  inv.status === "DRAFT"
                    ? `/invoices/edit?id=${encodeURIComponent(inv.id)}`
                    : `/invoices/view?id=${encodeURIComponent(inv.id)}`;
                const total = signedFiscalAmount(inv.documentType, inv.total);
                return (
                  <Link
                    className="quotation-register-card"
                    href={href}
                    key={inv.id}
                    role="listitem"
                    aria-label={`Open ${inv.number} for ${inv.customer.name}`}
                  >
                    <span className="quotation-register-main">
                      <strong>{inv.customer.name}</strong>
                      <small>
                        {shortDate(inv.issueDate)} · {inv.number} ·{" "}
                        {inv.kind === "STANDARD" ? "B2B Standard" : "B2C Simplified"}
                        {inv.documentType !== "INVOICE"
                          ? ` · ${inv.documentType.replaceAll("_", " ")}`
                          : ""}
                      </small>
                    </span>
                    <span className="quotation-register-validity">
                      <small>
                        {inv.qrBase64 ? (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                            }}
                          >
                            <QrCode size={13} /> QR ready
                          </span>
                        ) : inv.dueDate ? (
                          "Due date"
                        ) : (
                          "Status"
                        )}
                      </small>
                      <strong>
                        {inv.dueDate
                          ? shortDate(inv.dueDate)
                          : inv.paymentStatus.replaceAll("_", " ")}
                      </strong>
                    </span>
                    <strong className="quotation-register-amount">
                      {money(total)}
                    </strong>
                    <StatusPill status={inv.status} />
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className="empty-state">
              <ReceiptText size={30} />
              <h3>No matching invoices</h3>
              <p>Create a tax invoice or clear your current filters.</p>
              <Link className="button primary" href="/invoices/new">
                <Plus size={16} />
                New invoice
              </Link>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
