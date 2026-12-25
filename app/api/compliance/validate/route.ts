import { NextResponse } from "next/server";
import { validateFiscalDocument } from "@/lib/compliance/validator";
import { fiscalDocumentSchema } from "@/lib/schemas";
import { apiError } from "@/lib/http";

export async function POST(request: Request) {
  try {
    const document = fiscalDocumentSchema.parse(await request.json());
    const issues = validateFiscalDocument(document);
    return NextResponse.json({
      valid: !issues.some((issue) => issue.severity === "ERROR"),
      complianceVersion: document.complianceVersion,
      issues,
    });
  } catch (error) {
    return apiError(error);
  }
}
