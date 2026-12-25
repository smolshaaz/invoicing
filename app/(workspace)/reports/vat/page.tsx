"use client";

import { SettingsBackLink } from "@/components/settings-back-link";
import { useState } from "react";
import { Calculator, Download } from "@/lib/icons";
import { PageHeader } from "@/components/app-shell";
import { useProduct } from "@/components/product-context";
import { isPostedStatus, signedFiscalAmount } from "@/lib/calculations";
import { money } from "@/lib/format";
import { riyadhDate } from "@/lib/business-date";

export default function VatReport() {
  const { data, loading } = useProduct();
  const today = riyadhDate();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);

  const invoices =
    data?.invoices.filter(
      (invoice) =>
        isPostedStatus(invoice.status) &&
        invoice.issueDate >= from &&
        invoice.issueDate <= to,
    ) || [];

  const taxableSales = invoices.reduce(
    (sum, inv) => sum + signedFiscalAmount(inv.documentType, inv.subtotal),
    0,
  );
  const outputVat = invoices.reduce(
    (sum, inv) => sum + signedFiscalAmount(inv.documentType, inv.vatTotal),
    0,
  );
  const grossSales = invoices.reduce(
    (sum, inv) => sum + signedFiscalAmount(inv.documentType, inv.total),
    0,
  );

  const exportCsv = () => {
    const rows = [
      ["documentType", "number", "date", "customer", "taxable", "vat", "total"],
      ...invoices.map((invoice) => [
        invoice.documentType,
        invoice.number,
        invoice.issueDate,
        invoice.customer.name,
        signedFiscalAmount(invoice.documentType, invoice.subtotal).toFixed(2),
        signedFiscalAmount(invoice.documentType, invoice.vatTotal).toFixed(2),
        signedFiscalAmount(invoice.documentType, invoice.total).toFixed(2),
      ]),
    ];
    const csv = rows
      .map((row) =>
        row
          .map((value) => `"${String(value).replaceAll('"', '""')}"`)
          .join(","),
      )
      .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `vat-summary-${from}-${to}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="page">
      <SettingsBackLink />
      <PageHeader
        title="VAT summary"
        description="Output VAT reconciliation across posted invoices, credit notes, and debit notes."
        secondary={
          <button
            className="button secondary"
            onClick={exportCsv}
            disabled={!invoices.length}
          >
            <Download size={16} />
            Export CSV
          </button>
        }
      />
      {loading ? (
        <div className="skeleton large-skeleton" />
      ) : (
        <>
          <div className="info-strip warning">
            <Calculator size={19} />
            <span>
              <strong>Reconciliation view only.</strong> Credit notes reduce
              output VAT and debit notes increase it. Verify with your tax
              advisor before filing a VAT return.
            </span>
          </div>
          <section className="panel period-filter">
            <div>
              <strong>Reporting period</strong>
              <span>
                {from} to {to} ({invoices.length} documents)
              </span>
            </div>
            <label>
              From
              <input
                type="date"
                value={from}
                max={to}
                onChange={(event) => setFrom(event.target.value)}
              />
            </label>
            <label>
              To
              <input
                type="date"
                value={to}
                min={from}
                onChange={(event) => setTo(event.target.value)}
              />
            </label>
          </section>
          <section className="vat-layout">
            <article className="vat-figure">
              <span>Net taxable sales</span>
              <strong>{money(taxableSales)}</strong>
              <p>Excluding VAT, signed by credit/debit notes</p>
            </article>
            <article className="vat-figure emphasized">
              <span>Net output VAT</span>
              <strong>{money(outputVat)}</strong>
              <p>Total VAT across posted documents in period</p>
            </article>
            <article className="vat-figure">
              <span>Total billed (incl. VAT)</span>
              <strong>{money(grossSales)}</strong>
              <p>Gross sales value for selected date range</p>
            </article>
          </section>
        </>
      )}
    </div>
  );
}
