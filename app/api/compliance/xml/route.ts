import { NextResponse } from "next/server";
import { buildInvoiceXml } from "@/lib/compliance/xml";
import { computeInvoiceHash, signInvoiceXml } from "@/lib/compliance/sign";
import { loadStoredZatcaCredentials } from "@/lib/compliance/onboarding";
import { fiscalDocumentSchema } from "@/lib/schemas";
import { apiError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const document = fiscalDocumentSchema.parse(await request.json());
    const xml = buildInvoiceXml(document);
    const canonicalHash = computeInvoiceHash(xml);

    if (url.searchParams.get("sign") === "true") {
      const creds = loadStoredZatcaCredentials();
      if (!creds) {
        return NextResponse.json(
          {
            error:
              "ZATCA EGS is not onboarded yet. Complete onboarding on the ZATCA setup page before signing.",
          },
          { status: 409 },
        );
      }
      const cert =
        creds.environment === "developer-portal"
          ? creds.complianceCsid.binarySecurityToken
          : (creds.productionCsid ?? creds.complianceCsid).binarySecurityToken;
      const signed = signInvoiceXml(xml, {
        certificate: cert,
        privateKeyPem: creds.privateKeyPem,
      });
      return NextResponse.json({
        unsignedXml: xml,
        signedXml: signed.signedXml,
        xmlHash: signed.xmlHash,
        qrBase64: signed.qrBase64,
        signingTime: signed.signingTime,
      });
    }

    return NextResponse.json({
      xml,
      invoiceHash: canonicalHash,
    });
  } catch (error) {
    return apiError(error);
  }
}
