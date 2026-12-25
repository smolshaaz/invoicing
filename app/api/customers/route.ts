import { NextResponse } from "next/server";
import { repository } from "@/lib/db";
import { customerSchema } from "@/lib/schemas";
import { apiError } from "@/lib/http";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json(repository.customers.list());
}
export async function POST(request: Request) {
  try {
    const input = customerSchema.parse(await request.json());
    return NextResponse.json(
      repository.customers.create({
        ...input,
        email: input.email || undefined,
        phone: input.phone || undefined,
        vatNumber: input.vatNumber || undefined,
      }),
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
