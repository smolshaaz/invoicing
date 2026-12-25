import { NextResponse } from "next/server";
import { repository } from "@/lib/db";
import { apiError } from "@/lib/http";
import { organisationSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(repository.organisation.get());
}

export async function PATCH(request: Request) {
  try {
    const input = organisationSchema.parse(await request.json());
    return NextResponse.json(repository.organisation.update(input));
  } catch (error) {
    return apiError(error);
  }
}
