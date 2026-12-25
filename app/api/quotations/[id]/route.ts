import { NextResponse } from "next/server";
import { repository } from "@/lib/db";
import { apiError } from "@/lib/http";
import { quotationActionSchema, quotationSchema } from "@/lib/schemas";
export const dynamic = "force-dynamic";
export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const quote = repository.quotations.get(id);
  return quote
    ? NextResponse.json(quote)
    : apiError(new Error("Quotation not found"), 404);
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const body = quotationActionSchema.parse(await request.json());
    if (body.action === "convert")
      return NextResponse.json(repository.quotations.convert(id, body.kind));
    if (body.action === "duplicate")
      return NextResponse.json(repository.quotations.duplicate(id), {
        status: 201,
      });
    return NextResponse.json(repository.quotations.transition(id, body.status));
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
    const input = quotationSchema.parse(await request.json());
    return NextResponse.json(repository.quotations.updateDraft(id, input));
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    repository.quotations.removeDraft(id);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiError(error);
  }
}
