import { repository } from "@/lib/db";
import { apiError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const invoice = repository.invoices.get(id);
    if (!invoice) return apiError(new Error("Invoice not found"), 404);

    const variant = new URL(request.url).searchParams.get("variant");
    const clearedXml = invoice.clearedInvoice
      ? Buffer.from(invoice.clearedInvoice, "base64").toString("utf8")
      : undefined;

    let xml: string | undefined;
    let suffix = "zatca";
    if (variant === "unsigned") {
      xml = invoice.archivedXml;
      suffix = "unsigned";
    } else if (variant === "signed") {
      xml = invoice.signedXml ?? invoice.archivedXml;
      suffix = invoice.signedXml ? "signed" : "sandbox";
    } else if (clearedXml) {
      xml = clearedXml;
      suffix = "cleared";
    } else if (invoice.signedXml) {
      xml = invoice.signedXml;
      suffix = "signed";
    } else {
      xml = invoice.archivedXml;
      suffix = "sandbox";
    }

    if (!xml)
      return apiError(new Error("This draft has no archived XML"), 409);

    return new Response(xml, {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="${invoice.number}-${suffix}.xml"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
