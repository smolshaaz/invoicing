import { NextResponse } from "next/server";
import { repository } from "@/lib/db";
import { apiError } from "@/lib/http";
import { catalogItemSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(repository.items.list());
}

export async function POST(request: Request) {
  try {
    const input = catalogItemSchema.parse(await request.json());
    return NextResponse.json(repository.items.create(input), { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
