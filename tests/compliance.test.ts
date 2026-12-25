import { describe, expect, it } from "vitest";
import { organisation, customers } from "../lib/data";
import { encodeTlv, decodeTlv } from "../lib/compliance/tlv";
import { validateFiscalDocument } from "../lib/compliance/validator";
import { documentTotals } from "../lib/calculations";
import type { FiscalDocument } from "../lib/types";

const valid: FiscalDocument = {
  id: "test",
  number: "INV-1",
  kind: "STANDARD",
  documentType: "INVOICE",
  status: "DRAFT",
  seller: organisation,
  customer: customers[0],
  issueDate: "2026-08-13",
  currency: "SAR",
  taxCurrency: "SAR",
  paymentMeans: "30",
  complianceVersion: "test",
  lines: [
    {
      id: "1",
      description: "Service",
      quantity: 2,
      unitCode: "PCE",
      unitPrice: 100,
      discount: 10,
      vatCategory: "S",
      vatRate: 15,
    },
  ],
};

describe("compliance primitives", () => {
  it("calculates invoice totals deterministically", () =>
    expect(documentTotals(valid)).toEqual({
      subtotal: 200,
      discount: 10,
      taxable: 190,
      vat: 28.5,
      total: 218.5,
    }));
  it("accepts the supported standard happy path", () =>
    expect(
      validateFiscalDocument(valid).filter((i) => i.severity === "ERROR"),
    ).toHaveLength(0));
  it("blocks invalid VAT and missing note reason", () => {
    const invalid = {
      ...valid,
      documentType: "CREDIT_NOTE" as const,
      seller: { ...organisation, vatNumber: "123" },
    };
    expect(validateFiscalDocument(invalid).map((i) => i.code)).toEqual(
      expect.arrayContaining([
        "LOCAL-SELLER-VAT",
        "LOCAL-NOTE-REFERENCE",
        "LOCAL-NOTE-REASON",
      ]),
    );
  });
  it("round-trips UTF-8 TLV values", () => {
    const fields = [
      { tag: 1, value: "شركة نورث ستار" },
      { tag: 2, value: "310123456700003" },
      { tag: 4, value: "218.50" },
    ];
    expect(decodeTlv(encodeTlv(fields))).toEqual(fields);
  });
});
