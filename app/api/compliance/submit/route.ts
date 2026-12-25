import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { repository } from "@/lib/db";
import {
  loadStoredZatcaCredentials,
  signAndSubmitDocumentToZatca,
  ZATCA_SANDBOX_TEST_VAT,
} from "@/lib/compliance/onboarding";
import { ZATCA_GENESIS_PIH } from "@/lib/compliance/xml";
import { qrPayloadToSvgDataUrl } from "@/lib/compliance/qr-image";
import { riyadhDate, riyadhTime } from "@/lib/business-date";
import { apiError } from "@/lib/http";
import type { FiscalDocument } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const submitSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("invoice"),
    invoiceId: z.string().min(1),
  }),
  z.object({
    mode: z.literal("smoke-test"),
    kind: z.enum(["STANDARD", "SIMPLIFIED"]).default("SIMPLIFIED"),
  }),
]);

export async function POST(request: Request) {
  try {
    const body = submitSchema.parse(await request.json());

    if (body.mode === "invoice") {
      const prepared = repository.invoices.prepareForZatca(body.invoiceId);
      const result = await signAndSubmitDocumentToZatca(prepared.fiscal);
      const updatedInvoice = repository.invoices.commitZatcaSubmission(
        body.invoiceId,
        prepared.fiscal,
        result,
      );
      return NextResponse.json(
        {
          ok: result.ok,
          invoice: updatedInvoice,
          submission: {
            ...result,
            signedXml: undefined,
            clearedXml: undefined,
            qrImageSource: qrPayloadToSvgDataUrl(result.qrBase64),
          },
        },
        {
          status: result.ok ? 200 : 422,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }

    // Smoke test: build a fresh Standard or Simplified sample invoice and test live against ZATCA.
    const creds = loadStoredZatcaCredentials();
    if (!creds) {
      return NextResponse.json(
        { error: "Connect the ZATCA EGS first before running a live test." },
        { status: 409 },
      );
    }

    const org = repository.organisation.get();
    const nowDate = new Date();
    const issueDate = riyadhDate(nowDate);
    const issueTime = riyadhTime(nowDate);
    const building =
      org.address?.buildingNumber?.trim() &&
      /^\d{4}$/.test(org.address.buildingNumber.trim())
        ? org.address.buildingNumber.trim()
        : "2322";
    const sellerVat =
      creds.environment === "developer-portal" &&
      creds.vatNumber === ZATCA_SANDBOX_TEST_VAT
        ? ZATCA_SANDBOX_TEST_VAT
        : creds.vatNumber;

    const sampleDoc: FiscalDocument = {
      id: `smoke_${Date.now()}`,
      number: `TEST-${issueDate.replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`,
      uuid: randomUUID(),
      kind: body.kind,
      documentType: "INVOICE",
      status: "VALIDATED",
      seller: {
        name: org.name?.trim() || creds.organizationName,
        vatNumber: sellerVat,
        additionalIdType: org.additionalIdType || "CRN",
        additionalId: org.additionalId?.trim() || "1010010000",
        address: {
          street: org.address?.street?.trim() || "Prince Sultan Street",
          buildingNumber: building,
          district: org.address?.district?.trim() || "Al-Murabba",
          city: org.address?.city?.trim() || "Riyadh",
          postalCode:
            org.address?.postalCode?.trim() &&
            /^\d{5}$/.test(org.address.postalCode.trim())
              ? org.address.postalCode.trim()
              : "23333",
          countryCode: "SA",
        },
      },
      customer:
        body.kind === "STANDARD"
          ? {
              name: "Fatoora Test Buyer LLC",
              vatNumber: "300000000000003",
              additionalIdType: "CRN",
              additionalId: "1010010001",
              address: {
                street: "Salah Al-Din Street",
                buildingNumber: "1111",
                district: "Al-Murooj",
                city: "Riyadh",
                postalCode: "12222",
                countryCode: "SA",
              },
            }
          : { name: "Walk-in Customer" },
      issueDate,
      issueTime,
      supplyDate: issueDate,
      currency: "SAR",
      taxCurrency: "SAR",
      paymentMeans: "10",
      counter: 1,
      previousHash: ZATCA_GENESIS_PIH,
      complianceVersion: "ZATCA-PHASE2-V2",
      lines: [
        {
          id: "1",
          description: "Professional consulting & implementation",
          quantity: 1,
          unitCode: "PCE",
          unitPrice: 200,
          discount: 0,
          vatCategory: "S",
          vatRate: 15,
        },
      ],
    };

    const result = await signAndSubmitDocumentToZatca(sampleDoc, {
      credentials: creds,
    });

    return NextResponse.json(
      {
        ok: result.ok,
        invoiceNumber: sampleDoc.number,
        kind: sampleDoc.kind,
        uuid: sampleDoc.uuid,
        submission: {
          ...result,
          signedXml: undefined,
          clearedXml: undefined,
          qrImageSource: qrPayloadToSvgDataUrl(result.qrBase64),
        },
      },
      {
        status: result.ok ? 200 : 422,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    return apiError(error);
  }
}
