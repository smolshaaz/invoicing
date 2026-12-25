import { NextResponse } from "next/server";
import { z } from "zod";
import { repository } from "@/lib/db";
import { paymentSchema } from "@/lib/schemas";
import { apiError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(repository.payments.list());
}

export async function POST(request: Request) {
  try {
    const input = await request.json();
    if (input.action === "reverse") {
      const value = z
        .object({
          paymentId: z.string().min(1),
          reason: z.string().trim().min(1).max(2000),
        })
        .parse(input);
      return NextResponse.json(
        repository.payments.reverse(value.paymentId, value.reason),
      );
    }
    const value = paymentSchema.parse(input);
    return NextResponse.json(
      repository.payments.create(
        value.invoiceId,
        value.amount,
        value.method,
        value.reference,
        value.paidAt,
        { idempotencyKey: value.idempotencyKey },
      ),
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
