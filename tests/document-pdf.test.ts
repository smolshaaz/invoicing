import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import {
  buildInvoiceDocumentModel,
  buildQuotationDocumentModel,
  formatPartyLines,
  splitItemDescription,
} from "../lib/document-layout";
import type { Party } from "../lib/types";

it("formats party lines without empty country bleed or duplicate district, and paginates quotations and invoices cleanly", () => {
  const emptySeller: Party = {
    name: "",
    address: {
      street: "",
      buildingNumber: "",
      district: "",
      city: "",
      postalCode: "",
      countryCode: "SA",
    },
  };
  expect(formatPartyLines(emptySeller)).toEqual([]);

  const duplicateDistrictCustomer: Party = {
    name: "BATTERJEE PHARMA",
    vatNumber: "300220162200003",
    address: {
      street: "Industrial Area",
      buildingNumber: "4233",
      district: "Industrial Area",
      city: "Jeddah",
      postalCode: "22426",
      countryCode: "SA",
    },
  };
  expect(formatPartyLines(duplicateDistrictCustomer)).toEqual([
    "4233 Industrial Area",
    "Jeddah 22426, Saudi Arabia",
    "VAT 300220162200003",
  ]);

  expect(
    splitItemDescription(
      "Compressed Air Piping\nSupply and erection of DN80 steel piping.",
    ),
  ).toEqual({
    title: "Compressed Air Piping",
    detail: "Supply and erection of DN80 steel piping.",
  });

  expect(
    splitItemDescription("Option A: Standard DN80 steel piping"),
  ).toEqual({
    title: "Option A: Standard DN80 steel piping",
  });

  const seller: Party = {
    name: "NORTHSTAR ARABIA TRADING CO.",
    nameAr: "شركة نورث ستار العربية للتجارة",
    vatNumber: "300104494800003",
    additionalIdType: "CRN",
    additionalId: "4030143942",
    email: "finance@northstar.sa",
    address: {
      street: "Al Imam Al Awzai Street",
      buildingNumber: "7776",
      district: "Al Wafa Dist.",
      city: "Jeddah",
      postalCode: "23786",
      countryCode: "SA",
    },
  };

  const lines = Array.from({ length: 11 }, (_, idx) => ({
    id: `line-${idx + 1}`,
    description: `Scope Item ${idx + 1}\nSupply, fabrication, mechanical installation, alignment, and testing for section ${idx + 1} as per approved site routing.`,
    quantity: 1,
    unitCode: "LS",
    unitPrice: 5000,
    discount: idx === 0 ? 500 : 0,
    discountMode: "PERCENTAGE" as const,
    discountValue: idx === 0 ? 10 : 0,
    vatCategory: "S" as const,
    vatRate: 15,
  }));

  const quoteModel = buildQuotationDocumentModel({
    numberLabel: "QUO-2026-0001",
    seller,
    customer: duplicateDistrictCustomer,
    issueDate: "2026-11-28",
    expiryDate: "2026-12-13",
    taxEnabled: true,
    lines,
    notes: "Client-issued cables.\n600A MCCB disconnect.",
    terms: "Valid for 15 days.\n50% advance, 30% progress, 20% completion.",
  });

  expect(quoteModel.pages.length).toBeGreaterThanOrEqual(2);
  expect(quoteModel.totals.discount).toBe(500);
  expect(quoteModel.metadata[0].label).toBe("Quotation number");

  const invoiceModel = buildInvoiceDocumentModel({
    numberLabel: "INV-2026-0099",
    seller,
    customer: duplicateDistrictCustomer,
    issueDate: "2026-11-28",
    supplyDate: "2026-11-28",
    dueDate: "2026-12-28",
    lines: lines.slice(0, 3),
    notes: "Thank you for your business.",
    paymentTerms: "Due within 30 days.",
    kind: "STANDARD",
    documentType: "INVOICE",
  });
  expect(invoiceModel.qrImageSource).toBeUndefined();
  expect(invoiceModel.pages.length).toBe(1);

  const generated = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--conditions=react-server",
        "--import",
        "tsx",
        "--input-type=module",
        "--eval",
        `
          const pdfModule = await import("./lib/document-pdf.ts");
          const renderCustomerDocumentPdf = pdfModule.renderCustomerDocumentPdf ?? pdfModule.default.renderCustomerDocumentPdf;
          const layoutModule = await import("./lib/document-layout.ts");
          const buildQuotationDocumentModel = layoutModule.buildQuotationDocumentModel ?? layoutModule.default.buildQuotationDocumentModel;
          const model = buildQuotationDocumentModel(${JSON.stringify({
            numberLabel: "QUO-2026-0001",
            seller,
            customer: duplicateDistrictCustomer,
            issueDate: "2026-11-28",
            expiryDate: "2026-12-13",
            taxEnabled: true,
            lines,
            notes: "Client-issued cables.\\n600A MCCB disconnect.",
            terms: "Valid for 15 days.",
          })});
          const bytes = await renderCustomerDocumentPdf(model);
          const header = Buffer.from(bytes.slice(0, 5)).toString("utf8");
          console.log(JSON.stringify({ header, length: bytes.length }));
        `,
      ],
      { cwd: process.cwd(), encoding: "utf8" },
    ).trim(),
  );

  expect(generated.header).toBe("%PDF-");
  expect(generated.length).toBeGreaterThan(5000);
});
