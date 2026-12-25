import { NextResponse } from "next/server";
import { repository } from "@/lib/db";
import { apiError } from "@/lib/http";
import { invoiceActionSchema, invoiceSchema } from "@/lib/schemas";
export const dynamic = "force-dynamic";
export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const invoice = repository.invoices.get(id);
  return invoice
    ? NextResponse.json(invoice)
    : apiError(new Error("Invoice not found"), 404);
}
export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    repository.invoices.removeDraft(id);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiError(error);
  }
}
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    return NextResponse.json(
      repository.invoices.updateDraft(
        id,
        invoiceSchema.parse(await request.json()),
      ),
    );
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const body = invoiceActionSchema.parse(await request.json());
    if (body.action === "issue-sandbox")
      return NextResponse.json(repository.invoices.issueSandbox(id));
    if (body.action === "duplicate")
      return NextResponse.json(repository.invoices.duplicate(id), {
        status: 201,
      });
    if (body.action === "record-bad-debt")
      return NextResponse.json(repository.invoices.recordBadDebt(id));
    return NextResponse.json(
      repository.invoices.createNote(id, body.type, body.reason),
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
