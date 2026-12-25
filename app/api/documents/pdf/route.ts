import { NextResponse, type NextRequest } from "next/server";
import { repository } from "@/lib/db";
import {
  buildInvoiceDocumentModel,
  buildQuotationDocumentModel,
} from "@/lib/document-layout";
import { renderCustomerDocumentPdf } from "@/lib/document-pdf";

const asciiFilenamePart = (value: string, fallback: string) =>
  value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || fallback;

export async function GET(request: NextRequest) {
  const kind = request.nextUrl.searchParams.get("kind");
  const id = request.nextUrl.searchParams.get("id");

  if (!id || (kind !== "quotation" && kind !== "invoice")) {
    return NextResponse.json(
      { error: "Specify kind=quotation|invoice and id" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (kind === "quotation") {
    const quote = repository.quotations.get(id);
    if (!quote) {
      return NextResponse.json(
        { error: "Quotation not found" },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }
    const seller = repository.organisation.get();
    const model = buildQuotationDocumentModel({
      numberLabel: quote.number,
      seller,
      customer: quote.customer,
      issueDate: quote.issueDate,
      expiryDate: quote.expiryDate,
      taxEnabled: quote.taxEnabled,
      lines: quote.lines,
      notes: quote.notes,
      terms: quote.terms,
    });
    const pdfBytes = await renderCustomerDocumentPdf(model);
    const filename = `Quotation-${asciiFilenamePart(quote.customer.name, "Customer")}-${asciiFilenamePart(quote.number, "Draft")}.pdf`;

    return new NextResponse(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const invoice = repository.invoices.get(id);
  if (!invoice) {
    return NextResponse.json(
      { error: "Invoice not found" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const model = buildInvoiceDocumentModel({
    numberLabel: invoice.number,
    seller: invoice.seller,
    customer: invoice.customer,
    issueDate: invoice.issueDate,
    supplyDate: invoice.supplyDate,
    dueDate: invoice.dueDate,
    lines: invoice.lines,
    notes: invoice.notes,
    paymentTerms: invoice.paymentTerms,
    kind: invoice.kind,
    documentType: invoice.documentType,
    originalInvoiceNumber: invoice.originalInvoiceNumber,
    adjustmentReason: invoice.adjustmentReason,
    qrBase64: invoice.qrBase64,
  });
  const pdfBytes = await renderCustomerDocumentPdf(model);
  const prefix =
    invoice.documentType === "CREDIT_NOTE"
      ? "CreditNote"
      : invoice.documentType === "DEBIT_NOTE"
        ? "DebitNote"
        : "Invoice";
  const filename = `${prefix}-${asciiFilenamePart(invoice.customer.name, "Customer")}-${asciiFilenamePart(invoice.number, "Draft")}.pdf`;

  return new NextResponse(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
