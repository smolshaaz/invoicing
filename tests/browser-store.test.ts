import { beforeEach, describe, expect, it } from "vitest";
import {
  browserWorkspaceFetch,
  resetBrowserDemoWorkspace,
} from "../lib/browser-store";
import { decodeTlvBytes } from "../lib/compliance/tlv";
import type { WorkspaceSnapshot } from "../components/product-context";
import type { InvoiceRecord, QuotationRecord } from "../lib/product-types";

describe("browser static sandbox store", () => {
  beforeEach(() => {
    resetBrowserDemoWorkspace();
  });

  it("seeds Saudi demo workspace with a live QR-stamped invoice", async () => {
    const workspace =
      await browserWorkspaceFetch<WorkspaceSnapshot>("/api/workspace");
    expect(workspace.customers.length).toBeGreaterThanOrEqual(3);
    expect(workspace.quotations.length).toBe(1);
    expect(workspace.invoices.length).toBe(2);

    const issued = workspace.invoices.find((inv) => inv.immutableAt);
    expect(issued).toBeDefined();
    expect(issued?.archivedXml).toContain("urn:oasis:names:specification:ubl:schema:xsd:Invoice-2");
    expect(issued?.qrBase64).toBeTruthy();
    expect(decodeTlvBytes(issued!.qrBase64!).length).toBe(5);
  });

  it("supports quotation conversion, invoice issuance, payment, and reversal", async () => {
    const converted = await browserWorkspaceFetch<InvoiceRecord>(
      "/api/quotations/quo_0001",
      {
        method: "POST",
        body: JSON.stringify({ action: "convert", kind: "STANDARD" }),
      },
    );
    expect(converted.status).toBe("DRAFT");
    expect(converted.quotationId).toBe("quo_0001");

    const issued = await browserWorkspaceFetch<InvoiceRecord>(
      `/api/invoices/${converted.id}`,
      {
        method: "POST",
        body: JSON.stringify({ action: "issue-sandbox" }),
      },
    );
    expect(issued.status).toBe("SANDBOX_ISSUED");
    expect(issued.counter).toBe(2);
    expect(issued.qrBase64).toBeTruthy();
    expect(issued.archivedXml).toContain("<cbc:InvoiceTypeCode name=\"0100000\">388</cbc:InvoiceTypeCode>");

    const payment = await browserWorkspaceFetch<{ id: string; amount: number }>(
      "/api/payments",
      {
        method: "POST",
        body: JSON.stringify({
          invoiceId: issued.id,
          amount: 1000,
          method: "BANK_TRANSFER",
          reference: "REF-1001",
          paidAt: new Date().toISOString(),
        }),
      },
    );
    expect(payment.amount).toBe(1000);

    await browserWorkspaceFetch("/api/payments", {
      method: "POST",
      body: JSON.stringify({
        action: "reverse",
        paymentId: payment.id,
        reason: "Duplicate test transfer",
      }),
    });

    const refreshed = await browserWorkspaceFetch<InvoiceRecord>(
      `/api/invoices/${issued.id}`,
    );
    expect(refreshed.paidAmount).toBe(0);
    expect(refreshed.paymentStatus).toBe("UNPAID");
  });

  it("validates all 6 ZATCA UBL 2.1 profiles locally in static mode", async () => {
    const result = await browserWorkspaceFetch<{
      ok: boolean;
      complianceChecks: Array<{ passed: boolean; qrTagCount: number }>;
    }>("/api/compliance/onboard", {
      method: "POST",
      body: JSON.stringify({
        environment: "developer-portal",
        otp: "123345",
        useSandboxTestVat: true,
      }),
    });
    expect(result.ok).toBe(true);
    expect(result.complianceChecks).toHaveLength(6);
    expect(result.complianceChecks.every((c) => c.passed && c.qrTagCount === 5)).toBe(true);

    const quote = await browserWorkspaceFetch<QuotationRecord>("/api/quotations/quo_0001");
    expect(quote.number).toContain("QUO-");
  });
});
