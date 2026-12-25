"use client";

import { useRef, useState } from "react";
import { useProduct } from "./product-context";
import type { PaymentRecord } from "@/lib/product-types";
import { money, shortDate } from "@/lib/format";
import styles from "./invoice-payment-history.module.css";

export function InvoicePaymentHistory({
  payments,
}: {
  payments: PaymentRecord[];
}) {
  const { mutate } = useProduct();
  const [editing, setEditing] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const busy = useRef(false);

  async function reverse(payment: PaymentRecord) {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setError("");
    try {
      await mutate("/api/payments", {
        method: "POST",
        body: JSON.stringify({
          action: "reverse",
          paymentId: payment.id,
          reason,
        }),
      });
      setEditing("");
      setReason("");
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not reverse the payment. Try again.",
      );
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  return (
    <div className={styles.history}>
      {payments.map((payment) => {
        const label = payment.reversalOf
          ? "Payment reversed"
          : `Payment · ${payment.method.replaceAll("_", " ").toLowerCase()}`;
        return (
          <article key={payment.id} className={styles.row}>
            <div className={styles.summary}>
              <div>
                <strong>{label}</strong>
                <p>
                  {shortDate(payment.paidAt.slice(0, 10))}
                  {payment.reference ? ` · ${payment.reference}` : ""}
                </p>
                {payment.reversalReason && (
                  <p>Reason: {payment.reversalReason}</p>
                )}
                {payment.reversedBy && (
                  <span className={styles.badge}>Reversed — kept in log</span>
                )}
              </div>
              <strong
                className={payment.amount < 0 ? styles.removed : styles.amount}
              >
                {money(payment.amount)}
              </strong>
            </div>
            <div className={styles.actions}>
              {!payment.reversalOf && !payment.reversedBy && (
                <button
                  type="button"
                  onClick={() => {
                    setEditing(payment.id);
                    setReason("");
                    setError("");
                  }}
                >
                  Reverse payment
                </button>
              )}
            </div>
            {editing === payment.id && (
              <div className={styles.correction}>
                <p>
                  This posts a reversal entry and restores the open balance. The
                  original record stays in history.
                </p>
                <label>
                  Reason
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="For example: duplicate entry"
                  />
                </label>
                <div className="actions">
                  <button
                    type="button"
                    className="button secondary"
                    disabled={working || reason.trim().length < 3}
                    onClick={() => void reverse(payment)}
                  >
                    {working ? "Saving…" : "Confirm reversal"}
                  </button>
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => setEditing("")}
                  >
                    Cancel
                  </button>
                </div>
                {error && (
                  <p role="alert" className="form-error">
                    {error}
                  </p>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
