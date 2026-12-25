import { NextResponse } from "next/server";
import { repository } from "@/lib/db";
import { apiError } from "@/lib/http";
import { customerSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const input = customerSchema.parse(await request.json());
    return NextResponse.json(
      repository.customers.update(id, {
        ...input,
        email: input.email || undefined,
        phone: input.phone || undefined,
        vatNumber: input.vatNumber || undefined,
      }),
    );
  } catch (error) {
    return apiError(error);
  }
}
