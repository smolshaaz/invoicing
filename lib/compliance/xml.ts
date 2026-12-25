import { create } from "xmlbuilder2";
import { documentTotals, lineTotals } from "../calculations";
import type { FiscalDocument, Party } from "../types";

export const ZATCA_GENESIS_PIH =
  "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==";

const NS = {
  invoice: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  cac: "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
  cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
  ext: "urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2",
};

/**
 * Deterministic ZATCA Phase 2 UBL 2.1 XML invoice builder following UBL 2.1 XSD
 * element ordering and KSA EN16931 / BR-KSA rules.
 */
export function buildInvoiceXml(document: FiscalDocument) {
  if (
    !document.uuid ||
    !document.issueTime ||
    !document.previousHash ||
    document.counter === undefined
  ) {
    throw new Error("Fiscal metadata must be allocated before XML generation.");
  }

  // The Saudi CIUS represents invoices and both tax-note types with the UBL
  // Invoice vocabulary. The semantic type is carried by InvoiceTypeCode.
  const typeCode =
    document.documentType === "CREDIT_NOTE"
      ? "381"
      : document.documentType === "DEBIT_NOTE"
        ? "383"
        : "388";
  const isNote = document.documentType !== "INVOICE";
  const totals = documentTotals(document);
  const root = create({ version: "1.0", encoding: "UTF-8" }).ele("Invoice", {
    xmlns: NS.invoice,
    "xmlns:cac": NS.cac,
    "xmlns:cbc": NS.cbc,
    "xmlns:ext": NS.ext,
  });

  root.ele("cbc:ProfileID").txt("reporting:1.0").up();
  root.ele("cbc:ID").txt(document.number).up();
  root.ele("cbc:UUID").txt(document.uuid).up();
  root.ele("cbc:IssueDate").txt(document.issueDate).up();
  root.ele("cbc:IssueTime").txt(document.issueTime).up();
  root
    .ele("cbc:InvoiceTypeCode", {
      name: document.kind === "STANDARD" ? "0100000" : "0200000",
    })
    .txt(typeCode)
    .up();
  root.ele("cbc:DocumentCurrencyCode").txt(document.currency).up();
  root.ele("cbc:TaxCurrencyCode").txt(document.taxCurrency).up();

  // UBL 2.1 XSD requires BillingReference before AdditionalDocumentReference.
  if (document.originalInvoiceNumber) {
    const billing = root
      .ele("cac:BillingReference")
      .ele("cac:InvoiceDocumentReference");
    billing.ele("cbc:ID").txt(document.originalInvoiceNumber).up();
    billing.up().up();
  }

  const icv = root.ele("cac:AdditionalDocumentReference");
  icv.ele("cbc:ID").txt("ICV").up();
  icv.ele("cbc:UUID").txt(String(document.counter)).up();
  const pih = root.ele("cac:AdditionalDocumentReference");
  pih.ele("cbc:ID").txt("PIH").up();
  pih
    .ele("cac:Attachment")
    .ele("cbc:EmbeddedDocumentBinaryObject", { mimeCode: "text/plain" })
    .txt(document.previousHash)
    .up()
    .up();

  addParty(
    root.ele("cac:AccountingSupplierParty").ele("cac:Party"),
    document.seller,
    true,
    document.kind === "STANDARD",
  );
  addParty(
    root.ele("cac:AccountingCustomerParty").ele("cac:Party"),
    document.customer,
    false,
    document.kind === "STANDARD",
  );

  // BR-KSA-15: Standard tax invoices (388) require ActualDeliveryDate.
  const deliveryDate =
    document.supplyDate ||
    (document.kind === "STANDARD" && !isNote ? document.issueDate : undefined);
  if (deliveryDate && !isNote) {
    root
      .ele("cac:Delivery")
      .ele("cbc:ActualDeliveryDate")
      .txt(deliveryDate)
      .up()
      .up();
  }

  // UBL 2.1 XSD requires PaymentMeansCode whenever PaymentMeans is present.
  if (document.paymentMeans || document.adjustmentReason || isNote) {
    const payment = root.ele("cac:PaymentMeans");
    payment
      .ele("cbc:PaymentMeansCode")
      .txt(document.paymentMeans || "30")
      .up();
    if (document.adjustmentReason) {
      payment.ele("cbc:InstructionNote").txt(document.adjustmentReason).up();
    }
  }

  // BR-KSA-EN16931-R053 / KSA-11: Two TaxTotal blocks are required in SAR:
  // 1) VAT total in tax accounting currency (no TaxSubtotal)
  // 2) VAT total in document currency with per-category TaxSubtotals
  root
    .ele("cac:TaxTotal")
    .ele("cbc:TaxAmount", { currencyID: document.taxCurrency })
    .txt(totals.vat.toFixed(2))
    .up()
    .up();

  const taxTotal = root.ele("cac:TaxTotal");
  taxTotal
    .ele("cbc:TaxAmount", { currencyID: document.currency })
    .txt(totals.vat.toFixed(2))
    .up();
  for (const category of new Set(
    document.lines.map((line) => `${line.vatCategory}:${line.vatRate}`),
  )) {
    const [code, rate] = category.split(":");
    const matching = document.lines.filter(
      (line) => line.vatCategory === code && line.vatRate === Number(rate),
    );
    const categoryTotals = documentTotals({ lines: matching });
    const subtotal = taxTotal.ele("cac:TaxSubtotal");
    subtotal
      .ele("cbc:TaxableAmount", { currencyID: document.currency })
      .txt(categoryTotals.taxable.toFixed(2))
      .up();
    subtotal
      .ele("cbc:TaxAmount", { currencyID: document.currency })
      .txt(categoryTotals.vat.toFixed(2))
      .up();
    const taxCategory = subtotal.ele("cac:TaxCategory");
    taxCategory.ele("cbc:ID").txt(code).up();
    taxCategory.ele("cbc:Percent").txt(Number(rate).toFixed(2)).up();
    const exempt = matching.find((line) => line.exemptionReasonCode);
    if (exempt?.exemptionReasonCode)
      taxCategory
        .ele("cbc:TaxExemptionReasonCode")
        .txt(exempt.exemptionReasonCode)
        .up();
    if (exempt?.exemptionReason)
      taxCategory
        .ele("cbc:TaxExemptionReason")
        .txt(exempt.exemptionReason)
        .up();
    taxCategory.ele("cac:TaxScheme").ele("cbc:ID").txt("VAT").up().up();
  }

  // Discounts in this workspace are line-level (InvoiceLine/AllowanceCharge), so
  // LineExtensionAmount is already net of line discounts and document-level
  // AllowanceTotalAmount is 0.00 per EN16931 BR-CO-13.
  const money = root.ele("cac:LegalMonetaryTotal");
  money
    .ele("cbc:LineExtensionAmount", { currencyID: document.currency })
    .txt(totals.taxable.toFixed(2))
    .up();
  money
    .ele("cbc:TaxExclusiveAmount", { currencyID: document.currency })
    .txt(totals.taxable.toFixed(2))
    .up();
  money
    .ele("cbc:TaxInclusiveAmount", { currencyID: document.currency })
    .txt(totals.total.toFixed(2))
    .up();
  money
    .ele("cbc:AllowanceTotalAmount", { currencyID: document.currency })
    .txt("0.00")
    .up();
  money
    .ele("cbc:PrepaidAmount", { currencyID: document.currency })
    .txt("0.00")
    .up();
  money
    .ele("cbc:PayableAmount", { currencyID: document.currency })
    .txt(totals.total.toFixed(2))
    .up();

  document.lines.forEach((line, index) => {
    const amounts = lineTotals(line);
    const lineNode = root.ele("cac:InvoiceLine");
    lineNode
      .ele("cbc:ID")
      .txt(String(index + 1))
      .up();
    lineNode
      .ele("cbc:InvoicedQuantity", { unitCode: line.unitCode })
      .txt(String(line.quantity))
      .up();
    lineNode
      .ele("cbc:LineExtensionAmount", { currencyID: document.currency })
      .txt(amounts.taxable.toFixed(2))
      .up();
    if (line.discount > 0) {
      const allowance = lineNode.ele("cac:AllowanceCharge");
      allowance.ele("cbc:ChargeIndicator").txt("false").up();
      allowance.ele("cbc:AllowanceChargeReason").txt("Discount").up();
      allowance
        .ele("cbc:Amount", { currencyID: document.currency })
        .txt(line.discount.toFixed(2))
        .up();
    }
    const lineTax = lineNode.ele("cac:TaxTotal");
    lineTax
      .ele("cbc:TaxAmount", { currencyID: document.currency })
      .txt(amounts.vat.toFixed(2))
      .up();
    lineTax
      .ele("cbc:RoundingAmount", { currencyID: document.currency })
      .txt(amounts.total.toFixed(2))
      .up();
    const item = lineNode.ele("cac:Item");
    item.ele("cbc:Name").txt(line.description).up();
    const classified = item.ele("cac:ClassifiedTaxCategory");
    classified.ele("cbc:ID").txt(line.vatCategory).up();
    classified.ele("cbc:Percent").txt(line.vatRate.toFixed(2)).up();
    classified.ele("cac:TaxScheme").ele("cbc:ID").txt("VAT").up().up();
    lineNode
      .ele("cac:Price")
      .ele("cbc:PriceAmount", { currencyID: document.currency })
      .txt(line.unitPrice.toFixed(2))
      .up()
      .up();
  });

  return root.end({ prettyPrint: false });
}

function hasCompleteAddress(address: Party["address"]): boolean {
  return Boolean(
    address &&
      address.street?.trim() &&
      address.buildingNumber?.trim() &&
      address.district?.trim() &&
      address.city?.trim() &&
      address.postalCode?.trim() &&
      address.countryCode?.trim(),
  );
}

function addParty(
  node: ReturnType<ReturnType<typeof create>["ele"]>,
  party: FiscalDocument["seller"],
  seller: boolean,
  requireBuyerDetails: boolean,
) {
  if (party.additionalId && party.additionalIdType)
    node
      .ele("cac:PartyIdentification")
      .ele("cbc:ID", { schemeID: party.additionalIdType })
      .txt(party.additionalId)
      .up()
      .up();
  if (party.address && (seller || requireBuyerDetails || hasCompleteAddress(party.address))) {
    const address = node.ele("cac:PostalAddress");
    if (party.address.street?.trim())
      address.ele("cbc:StreetName").txt(party.address.street.trim()).up();
    if (party.address.buildingNumber?.trim())
      address
        .ele("cbc:BuildingNumber")
        .txt(party.address.buildingNumber.trim())
        .up();
    if (party.address.district?.trim())
      address
        .ele("cbc:CitySubdivisionName")
        .txt(party.address.district.trim())
        .up();
    if (party.address.city?.trim())
      address.ele("cbc:CityName").txt(party.address.city.trim()).up();
    if (party.address.postalCode?.trim())
      address.ele("cbc:PostalZone").txt(party.address.postalCode.trim()).up();
    address
      .ele("cac:Country")
      .ele("cbc:IdentificationCode")
      .txt(party.address.countryCode || "SA")
      .up()
      .up();
  }
  if (party.vatNumber?.trim()) {
    const tax = node.ele("cac:PartyTaxScheme");
    tax.ele("cbc:CompanyID").txt(party.vatNumber.trim()).up();
    tax.ele("cac:TaxScheme").ele("cbc:ID").txt("VAT").up().up();
  } else if (seller) {
    throw new Error("Seller VAT number is required.");
  } else if (requireBuyerDetails) {
    // TaxScheme without CompanyID when a standard buyer has another legal ID.
    node.ele("cac:PartyTaxScheme").ele("cac:TaxScheme").ele("cbc:ID").txt("VAT").up().up();
  }
  if (party.name?.trim()) {
    node
      .ele("cac:PartyLegalEntity")
      .ele("cbc:RegistrationName")
      .txt(party.name.trim())
      .up()
      .up();
  }
}
