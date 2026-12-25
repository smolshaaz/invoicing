"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, ArrowRight, RefreshCw } from "@/lib/icons";
import { useProduct } from "@/components/product-context";
import { isStaticExport } from "@/lib/demo-mode";
import styles from "@/components/settings-menu.module.css";

const groups = [
  {
    title: "Company & compliance",
    links: [
      [
        "/organisation",
        "Company details",
        "Legal Arabic/English name, 15-digit VAT number, CRN, and Saudi national address",
      ],
      [
        "/compliance",
        "ZATCA Phase 2 setup",
        "Onboard EGS device, run 6 official compliance checks, and test live Clearance & Reporting",
      ],
    ],
  },
  {
    title: "Reports & audit",
    links: [
      [
        "/reports/vat",
        "VAT summary",
        "Output VAT reconciliation across issued invoices, credit notes, and debit notes",
      ],
      [
        "/reports/receivables",
        "Receivables aging",
        "Open unpaid invoice balances grouped by due-date aging bucket",
      ],
      [
        "/audit",
        "Audit log",
        "Append-only history of quotation, invoice, payment, and ZATCA events",
      ],
    ],
  },
];

export default function SettingsPage() {
  const { resetDemo } = useProduct();
  const [resetDone, setResetDone] = useState(false);

  const handleReset = async () => {
    await resetDemo();
    setResetDone(true);
    window.setTimeout(() => setResetDone(false), 2500);
  };

  return (
    <div className={`page daily-page ${styles.page}`}>
      <Link href="/dashboard" className="back-link">
        <ArrowLeft size={18} aria-hidden="true" /> Back to Overview
      </Link>
      <div className="daily-heading">
        <h1>Settings &amp; reports</h1>
        <p>Configure your seller identity, ZATCA device, and tax reports.</p>
      </div>
      <div className={styles.groups}>
        {groups.map((group) => (
          <section key={group.title}>
            <h2>{group.title}</h2>
            <div className={styles.links}>
              {group.links.map(([href, title, description]) => (
                <Link href={href} key={href}>
                  <span>
                    <strong>{title}</strong>
                    <small>{description}</small>
                  </span>
                  <ArrowRight size={20} aria-hidden="true" />
                </Link>
              ))}
            </div>
          </section>
        ))}

        {isStaticExport() && (
          <section>
            <h2>Browser sandbox storage</h2>
            <div className="panel" style={{ padding: "18px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", flexWrap: "wrap" }}>
              <div>
                <strong>Reset local sandbox data</strong>
                <p className="muted" style={{ margin: "4px 0 0" }}>
                  Clears browser localStorage and restores the sample Saudi customers, quotation, and QR-stamped invoice.
                </p>
              </div>
              <button
                type="button"
                className="button secondary"
                onClick={() => void handleReset()}
              >
                <RefreshCw size={15} />
                {resetDone ? "Demo data restored" : "Reset demo data"}
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
