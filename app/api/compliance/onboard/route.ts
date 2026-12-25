import { NextResponse } from "next/server";
import { z } from "zod";
import { repository } from "@/lib/db";
import {
  getZatcaConnectionSummary,
  runZatcaOnboarding,
} from "@/lib/compliance/onboarding";
import { apiError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const onboardRequestSchema = z.object({
  environment: z
    .enum(["developer-portal", "simulation", "production"])
    .default("developer-portal"),
  otp: z.string().trim().optional(),
  useSandboxTestVat: z.boolean().optional(),
  businessCategory: z.string().trim().max(120).optional(),
});

export async function GET() {
  try {
    return NextResponse.json(getZatcaConnectionSummary(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = onboardRequestSchema.parse(await request.json());
    const organisation = repository.organisation.get();

    const result = await runZatcaOnboarding({
      environment: body.environment,
      otp: body.otp,
      organisation,
      useSandboxTestVat: body.useSandboxTestVat,
      businessCategory: body.businessCategory,
    });

    repository.egs.updateOnboarding({
      environment: body.environment.toUpperCase(),
      ...result.egsRecord,
    });

    return NextResponse.json(result, {
      status: result.ok ? 200 : 422,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}
