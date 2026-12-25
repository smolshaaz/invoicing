import { NextResponse } from "next/server";
import { repository } from "@/lib/db";
import { invoiceSchema } from "@/lib/schemas";
import { apiError } from "@/lib/http";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json(repository.invoices.list());
}
export async function POST(request: Request) {
  try {
    return NextResponse.json(
      repository.invoices.create(invoiceSchema.parse(await request.json())),
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
