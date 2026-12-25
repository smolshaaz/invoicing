import { NextResponse } from "next/server";
import { repository } from "@/lib/db";
import { quotationSchema } from "@/lib/schemas";
import { apiError } from "@/lib/http";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json(repository.quotations.list());
}
export async function POST(request: Request) {
  try {
    return NextResponse.json(
      repository.quotations.create(quotationSchema.parse(await request.json())),
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
