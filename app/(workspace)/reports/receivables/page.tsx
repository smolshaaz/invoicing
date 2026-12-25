"use client";

import { SettingsBackLink } from "@/components/settings-back-link";
import Link from "next/link";
import { ChartBar } from "@/lib/icons";
import { PageHeader, StatusPill } from "@/components/app-shell";
import { useProduct } from "@/components/product-context";
import { canReceiveInvoicePayment } from "@/lib/invoice-payment-eligibility";
import { money, shortDate } from "@/lib/format";
import { riyadhDate } from "@/lib/business-date";

export default function ReceivablesReport() {
  const { data, loading } = useProduct();
  const invoices = data?.invoices || [];

  const open = invoices
    .filter((inv) => canReceiveInvoicePayment(inv))
    .map((inv) => ({
      invoice: inv,
      balance: Math.max(
        0,
        Math.round((inv.total - inv.paidAmount - inv.badDebtAmount) * 100) /
          100,
      ),
    }))
    .filter((item) => item.balance > 0)
    .sort(
      (a, b) =>
        (a.invoice.dueDate || "9999").localeCompare(
          b.invoice.dueDate || "9999",
        ) || b.balance - a.balance,
    );

  const buckets = { current: 0, due30: 0, due60: 0, older: 0, undated: 0 };
  const todayMs = new Date(`${riyadhDate()}T00:00:00Z`).getTime();
  for (const item of open) {
    const cents = Math.round(item.balance * 100);
    if (!item.invoice.dueDate) {
      buckets.undated += cents;
      continue;
    }
    const days = Math.floor(
      (todayMs - new Date(`${item.invoice.dueDate}T00:00:00Z`).getTime()) /
        86400000,
    );
    if (days <= 0) buckets.current += cents;
    else if (days <= 30) buckets.due30 += cents;
    else if (days <= 60) buckets.due60 += cents;
    else buckets.older += cents;
  }

  return (
    <div className="page">
      <SettingsBackLink />
      <PageHeader
        title="Receivables aging"
        description="Unpaid issued invoices grouped by days past due."
      />
      {loading ? (
        <div className="skeleton large-skeleton" />
      ) : (
        <>
          <section className="metric-strip">
            <article>
              <span>Current / not yet due</span>
              <strong>{money(buckets.current / 100)}</strong>
            </article>
            <article>
              <span>1–30 days overdue</span>
              <strong>{money(buckets.due30 / 100)}</strong>
            </article>
            <article>
              <span>31–60 days overdue</span>
              <strong>{money(buckets.due60 / 100)}</strong>
            </article>
            <article>
              <span>61+ days overdue</span>
              <strong>{money(buckets.older / 100)}</strong>
            </article>
          </section>

          <section className="panel register-panel">
            {open.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Customer</th>
                      <th>Due date</th>
                      <th>Status</th>
                      <th className="numeric">Balance due</th>
                    </tr>
                  </thead>
                  <tbody>
                    {open.map(({ invoice, balance }) => (
                      <tr key={invoice.id}>
                        <td>
                          <Link
                            className="document-number"
                            href={`/invoices/view?id=${encodeURIComponent(invoice.id)}`}
                          >
                            {invoice.number}
                          </Link>
                        </td>
                        <td>
                          <Link
                            href={`/customers/view?id=${encodeURIComponent(invoice.customerId)}`}
                          >
                            {invoice.customer.name}
                          </Link>
                        </td>
                        <td>
                          {invoice.dueDate
                            ? shortDate(invoice.dueDate)
                            : "Not set"}
                        </td>
                        <td>
                          <StatusPill status={invoice.paymentStatus} />
                        </td>
                        <td className="numeric">
                          <strong>{money(balance)}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-state">
                <ChartBar size={30} />
                <h3>No unpaid invoices</h3>
                <p>
                  Issued invoices with an open balance appear here with aging
                  buckets.
                </p>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
