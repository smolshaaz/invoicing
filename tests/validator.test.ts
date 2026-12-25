import { describe, expect, it } from "vitest";
import { validateFiscalDocument } from "../lib/compliance/validator";
import type { FiscalDocument, ValidationIssue } from "../lib/types";
import { makeDraftDocument } from "./fixtures";

function codes(
  document: FiscalDocument,
  severity?: ValidationIssue["severity"],
) {
  return validateFiscalDocument(document)
    .filter((issue) => !severity || issue.severity === severity)
    .map((issue) => issue.code);
}

describe("fiscal document validation", () => {
  it("accepts a complete standard-invoice candidate", () => {
    expect(codes(makeDraftDocument(), "ERROR")).toEqual([]);
  });

  it("requires the Saudi seller identity and structured address", () => {
    const document = makeDraftDocument({
      seller: { name: " ", vatNumber: "123", additionalIdType: "CRN" },
    });

    expect(codes(document, "ERROR")).toEqual(
      expect.arrayContaining([
        "LOCAL-SELLER-NAME",
        "LOCAL-SELLER-VAT",
        "LOCAL-SELLER-ID",
        "LOCAL-SELLER-ADDRESS",
      ]),
    );
  });

  it("requires buyer identity, address, and payment means on standard invoices", () => {
    const document = makeDraftDocument({
      customer: { name: "" },
      paymentMeans: undefined,
    });

    expect(codes(document, "ERROR")).toEqual(
      expect.arrayContaining([
        "LOCAL-BUYER-NAME",
        "LOCAL-BUYER-ADDRESS",
        "LOCAL-BUYER-ID",
        "LOCAL-PAYMENT-MEANS",
      ]),
    );
  });

  it.each([
    [{ issueDate: "13-08-2026" }, "LOCAL-ISSUE-DATE"],
    [{ lines: [] }, "LOCAL-LINES"],
    [
      { lines: [{ ...makeDraftDocument().lines[0], description: "" }] },
      "LOCAL-LINE-DESCRIPTION",
    ],
    [
      { lines: [{ ...makeDraftDocument().lines[0], quantity: 0 }] },
      "LOCAL-LINE-QUANTITY",
    ],
    [
      { lines: [{ ...makeDraftDocument().lines[0], unitPrice: -1 }] },
      "LOCAL-LINE-NONNEGATIVE",
    ],
    [
      { lines: [{ ...makeDraftDocument().lines[0], discount: 201 }] },
      "LOCAL-DISCOUNT-LIMIT",
    ],
    [
      { lines: [{ ...makeDraftDocument().lines[0], vatRate: 5 }] },
      "LOCAL-STANDARD-VAT",
    ],
  ] as Array<[Partial<FiscalDocument>, string]>)(
    "rejects malformed fiscal input with %s",
    (overrides, expectedCode) => {
      expect(codes(makeDraftDocument(overrides), "ERROR")).toContain(
        expectedCode,
      );
    },
  );

  it.each(["Z", "E", "O"] as const)(
    "requires a reason code and narrative for %s-rated lines",
    (vatCategory) => {
      const document = makeDraftDocument({
        lines: [{ ...makeDraftDocument().lines[0], vatCategory, vatRate: 0 }],
      });

      expect(codes(document, "ERROR")).toContain("LOCAL-TAX-REASON");
    },
  );

  it("accepts a fully explained zero-rated line", () => {
    const document = makeDraftDocument({
      lines: [
        {
          ...makeDraftDocument().lines[0],
          vatCategory: "Z",
          vatRate: 0,
          exemptionReasonCode: "VATEX-SA-32",
          exemptionReason: "Export of goods",
        },
      ],
    });

    expect(codes(document, "ERROR")).not.toContain("LOCAL-TAX-REASON");
  });

  it.each(["CREDIT_NOTE", "DEBIT_NOTE"] as const)(
    "requires an original invoice and adjustment reason for a %s",
    (documentType) => {
      const document = makeDraftDocument({ documentType });

      expect(codes(document, "ERROR")).toEqual(
        expect.arrayContaining(["LOCAL-NOTE-REFERENCE", "LOCAL-NOTE-REASON"]),
      );
    },
  );

  it("emits the simplified-buyer VAT diagnostic as a warning, not an error", () => {
    const issues = validateFiscalDocument(
      makeDraftDocument({ kind: "SIMPLIFIED", paymentMeans: undefined }),
    );
    const diagnostic = issues.find(
      (issue) => issue.code === "LOCAL-SIMPLIFIED-BUYER-VAT",
    );

    expect(diagnostic).toMatchObject({
      path: "customer.vatNumber",
      severity: "WARNING",
    });
    expect(issues.filter((issue) => issue.severity === "ERROR")).toEqual([]);
  });

  it("rejects a non-SAR tax currency even when the document currency differs", () => {
    const document = makeDraftDocument({
      currency: "USD" as FiscalDocument["currency"],
      taxCurrency: "USD" as FiscalDocument["taxCurrency"],
    });

    expect(codes(document, "ERROR")).toContain("LOCAL-TAX-CURRENCY");
  });
});
