import { describe, expect, it } from "vitest";
import { documentTotals, lineTotals, round2 } from "../lib/calculations";
import type { LineItem } from "../lib/types";

function line(overrides: Partial<LineItem> = {}): LineItem {
  return {
    id: "line",
    description: "Precision test",
    quantity: 1,
    unitCode: "PCE",
    unitPrice: 0,
    discount: 0,
    vatCategory: "S",
    vatRate: 15,
    ...overrides,
  };
}

describe("money calculations", () => {
  it("uses commercial half-up rounding at two decimal places", () => {
    expect(round2("1.005")).toBe(1.01);
    expect(round2("2.675")).toBe(2.68);
    expect(round2("-1.005")).toBe(-1.01);
  });

  it("does not leak binary floating-point artifacts", () => {
    const amounts = lineTotals(line({ quantity: 3, unitPrice: 0.1 }));

    expect(amounts).toEqual({
      gross: 0.3,
      taxable: 0.3,
      vat: 0.05,
      total: 0.35,
    });
    expect(String(amounts.total)).not.toContain("000000000000");
  });

  it("rounds each fiscal line before aggregating document totals", () => {
    const tinyLines = Array.from({ length: 3 }, (_, index) =>
      line({ id: `line_${index}`, quantity: 1, unitPrice: 0.03, vatRate: 15 }),
    );

    expect(documentTotals({ lines: tinyLines })).toEqual({
      subtotal: 0.09,
      discount: 0,
      taxable: 0.09,
      vat: 0,
      total: 0.09,
    });
  });

  it("keeps discounts and mixed VAT categories exact to halalas", () => {
    const lines = [
      line({ id: "standard", quantity: 7, unitPrice: 19.99, discount: 9.97 }),
      line({
        id: "zero",
        quantity: 2,
        unitPrice: 10.005,
        vatCategory: "Z",
        vatRate: 0,
      }),
    ];

    expect(documentTotals({ lines })).toEqual({
      subtotal: 159.94,
      discount: 9.97,
      taxable: 149.97,
      vat: 19.49,
      total: 169.46,
    });
  });
});
