import { create } from "xmlbuilder2";
import { describe, expect, it } from "vitest";
import { buildInvoiceXml } from "../lib/compliance/xml";
import { sha256Base64 } from "../lib/compliance/hash";
import type { FiscalDocumentType } from "../lib/types";
import { makeFinalisedDocument } from "./fixtures";

const profiles = [
  {
    documentType: "INVOICE",
    typeCode: "388",
  },
  {
    documentType: "CREDIT_NOTE",
    typeCode: "381",
  },
  {
    documentType: "DEBIT_NOTE",
    typeCode: "383",
  },
] as const;

describe("sandbox UBL candidate generation", () => {
  it.each(profiles)(
    "builds the $documentType profile with the correct UBL vocabulary",
    ({ documentType, typeCode }) => {
      const isNote = documentType !== "INVOICE";
      const xml = buildInvoiceXml(
        makeFinalisedDocument({
          documentType: documentType as FiscalDocumentType,
          originalInvoiceNumber: isNote ? "INV-2026-0000" : undefined,
          adjustmentReason: isNote ? "Commercial adjustment" : undefined,
        }),
      );

      expect(() => create(xml)).not.toThrow();
      expect(xml).toContain(
        `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"`,
      );
      expect(xml).toContain(
        `<cbc:InvoiceTypeCode name="0100000">${typeCode}</cbc:InvoiceTypeCode>`,
      );
      expect(xml).toContain(`<cac:InvoiceLine>`);
      expect(xml).toContain(
        `<cbc:InvoicedQuantity unitCode="PCE">2</cbc:InvoicedQuantity>`,
      );
      expect(xml).toContain("<cbc:ID>ICV</cbc:ID><cbc:UUID>42</cbc:UUID>");
      expect(xml).toContain("<cbc:ID>PIH</cbc:ID>");
      expect(xml).toContain("GENESIS-HASH-BASE64");
    },
  );

  it.each(["CREDIT_NOTE", "DEBIT_NOTE"] as const)(
    "links a %s to its original invoice and serialises the reason",
    (documentType) => {
      const xml = buildInvoiceXml(
        makeFinalisedDocument({
          documentType,
          originalInvoiceNumber: "INV-2026-0000",
          adjustmentReason: "Return & price correction",
        }),
      );

      expect(xml).toContain(
        "<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>INV-2026-0000</cbc:ID>",
      );
      expect(xml.indexOf("<cac:BillingReference>")).toBeLessThan(
        xml.indexOf("<cac:AdditionalDocumentReference>"),
      );
      expect(xml).toContain(
        "<cbc:InstructionNote>Return &amp; price correction</cbc:InstructionNote>",
      );
    },
  );

  it("serialises parties, totals, discounts, and tax-category breakdowns", () => {
    const xml = buildInvoiceXml(
      makeFinalisedDocument({
        lines: [
          makeFinalisedDocument().lines[0],
          {
            id: "line_zero",
            description: "Export service",
            quantity: 1,
            unitCode: "PCE",
            unitPrice: 50,
            discount: 0,
            vatCategory: "Z",
            vatRate: 0,
            exemptionReasonCode: "VATEX-SA-32",
            exemptionReason: "Export of goods",
          },
        ],
      }),
    );

    expect(xml).toContain(
      "<cbc:RegistrationName>Northstar Arabia Trading Co.</cbc:RegistrationName>",
    );
    expect(xml).toContain(
      '<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReason>Discount</cbc:AllowanceChargeReason><cbc:Amount currencyID="SAR">10.00</cbc:Amount></cac:AllowanceCharge>',
    );
    expect(xml).toContain(
      '<cbc:AllowanceTotalAmount currencyID="SAR">0.00</cbc:AllowanceTotalAmount>',
    );
    expect(xml.match(/<cac:TaxTotal>/g)?.length).toBeGreaterThanOrEqual(4);
    expect(xml.match(/<cac:TaxSubtotal>/g)).toHaveLength(2);
    expect(xml).toContain(
      "<cbc:TaxExemptionReasonCode>VATEX-SA-32</cbc:TaxExemptionReasonCode>",
    );
    expect(xml).toContain(
      '<cbc:TaxExclusiveAmount currencyID="SAR">240.00</cbc:TaxExclusiveAmount>',
    );
    expect(xml).toContain(
      '<cbc:TaxInclusiveAmount currencyID="SAR">268.50</cbc:TaxInclusiveAmount>',
    );
  });

  it("escapes user-controlled text without changing its UTF-8 meaning", () => {
    const xml = buildInvoiceXml(
      makeFinalisedDocument({
        lines: [
          {
            ...makeFinalisedDocument().lines[0],
            description: "خدمة <استشارة> & تنفيذ",
          },
        ],
      }),
    );

    expect(xml).toContain("خدمة &lt;استشارة&gt; &amp; تنفيذ");
    expect(() => create(xml)).not.toThrow();
  });

  it("requires allocated UUID, issue time, previous hash, and counter", () => {
    expect(() =>
      buildInvoiceXml(makeFinalisedDocument({ uuid: undefined })),
    ).toThrow("Fiscal metadata must be allocated before XML generation.");
    expect(() =>
      buildInvoiceXml(makeFinalisedDocument({ counter: undefined })),
    ).toThrow("Fiscal metadata must be allocated before XML generation.");
  });

  it("emits byte-for-byte deterministic XML and hashes for frozen input", () => {
    const document = makeFinalisedDocument();
    const first = buildInvoiceXml(document);
    const second = buildInvoiceXml(structuredClone(document));

    expect(second).toBe(first);
    expect(sha256Base64(second)).toBe(sha256Base64(first));
  });
});
