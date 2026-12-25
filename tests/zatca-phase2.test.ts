import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, createSign, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateZatcaCsr } from "../lib/compliance/csr";
import {
  buildPhase1Qr,
  buildPhase2Qr,
  decodeTlvBytes,
} from "../lib/compliance/tlv";
import { buildInvoiceXml, ZATCA_GENESIS_PIH } from "../lib/compliance/xml";
import {
  canonicalizeInvoiceXml,
  computeInvoiceHash,
  extractQrFromXml,
  parseX509CertificateDetails,
  signInvoiceXml,
} from "../lib/compliance/sign";
import { buildQrMatrix, qrPayloadToSvgDataUrl } from "../lib/compliance/qr-image";
import { buildInvoiceDocumentModel, resolveQrImageSource } from "../lib/document-layout";
import { makeFinalisedDocument } from "./fixtures";

function makeSelfSignedTestCert(privateKeyPem: string) {
  const dir = mkdtempSync(join(tmpdir(), "zatca-cert-test-"));
  try {
    const keyPath = join(dir, "key.pem");
    const certPath = join(dir, "cert.pem");
    writeFileSync(keyPath, privateKeyPem, "utf8");
    execFileSync(
      "openssl",
      [
        "req",
        "-new",
        "-x509",
        "-key",
        keyPath,
        "-out",
        certPath,
        "-days",
        "365",
        "-subj",
        "/C=SA/O=Northstar Arabia Trading Co./OU=Riyadh/CN=TST-TEST-310123456700003",
      ],
      { stdio: "pipe" },
    );
    const certPem = execFileSync("cat", [certPath], { encoding: "utf8" });
    const rawBase64 = certPem
      .replace(/-----BEGIN CERTIFICATE-----/g, "")
      .replace(/-----END CERTIFICATE-----/g, "")
      .replace(/\s+/g, "");
    // Mimic ZATCA's double-base64 binarySecurityToken format
    const binarySecurityToken = Buffer.from(rawBase64, "utf8").toString("base64");
    return { certPem, binarySecurityToken };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("ZATCA Phase 2 pure Node.js compliance engine", () => {
  it("generates a valid secp256k1 PKCS#10 CSR with ZATCA OIDs verifiable by OpenSSL", () => {
    const generated = generateZatcaCsr({
      environment: "developer-portal",
      commonName: "EGS-TEST-310123456700003",
      organizationName: "Northstar Arabia Trading Co.",
      organizationUnitName: "Riyadh Branch",
      vatNumber: "310123456700003",
      locationAddress: "Riyadh",
      businessCategory: "Automotive Services",
    });

    expect(generated.templateName).toBe("TSTZATCA-Code-Signing");
    expect(generated.csrPem).toContain("-----BEGIN CERTIFICATE REQUEST-----");
    expect(Buffer.from(generated.csrBase64, "base64").toString("utf8")).toBe(
      generated.csrPem,
    );

    const parsedText = execFileSync(
      "openssl",
      ["req", "-noout", "-text", "-verify"],
      { input: generated.csrPem, encoding: "utf8" },
    );
    expect(parsedText).toContain("TSTZATCA-Code-Signing");
    expect(parsedText).toContain("310123456700003");
    expect(parsedText).toContain("1100");
    expect(parsedText).toContain("secp256k1");
  });

  it("encodes and decodes Phase 1 (5-tag) and Phase 2 (9-tag) binary TLV QR codes", () => {
    const p1 = buildPhase1Qr({
      sellerName: "شركة نورث ستار العربية",
      vatNumber: "310123456700003",
      timestamp: "2026-12-25T12:30:00",
      invoiceTotal: "218.50",
      vatTotal: "28.50",
    });
    const decodedP1 = decodeTlvBytes(p1);
    expect(decodedP1).toHaveLength(5);
    expect(decodedP1[0].bytes.toString("utf8")).toBe("شركة نورث ستار العربية");
    expect(decodedP1[0].bytes.length).toBeGreaterThan("شركة نورث ستار العربية".length);

    const fakePubKey = Buffer.alloc(88, 0xab);
    const fakeCaSig = Buffer.alloc(71, 0xcd);
    const p2 = buildPhase2Qr({
      sellerName: "شركة نورث ستار العربية",
      vatNumber: "310123456700003",
      timestamp: "2026-12-25T12:30:00",
      invoiceTotal: "218.50",
      vatTotal: "28.50",
      invoiceHashBase64: "sRK9mVj9x9O9f/2uQvo3ZoatfnNI6XQehNdAE+wo0Sg=",
      ecdsaSignatureBase64: "MEUCIQDummySignatureBase64==",
      publicKeyDer: fakePubKey,
      certificateSignature: fakeCaSig,
    });
    const decodedP2 = decodeTlvBytes(p2);
    expect(decodedP2).toHaveLength(9);
    expect(decodedP2[7].tag).toBe(8);
    expect(decodedP2[7].bytes.equals(fakePubKey)).toBe(true);
    expect(decodedP2[8].tag).toBe(9);
    expect(decodedP2[8].bytes.equals(fakeCaSig)).toBe(true);
  });

  it("signs a simplified UBL 2.1 invoice with C14N 1.1 hash, XAdES-BES, and 9-tag QR", () => {
    const { privateKey } = generateKeyPairSync("ec", {
      namedCurve: "secp256k1",
    });
    const privateKeyPem = privateKey
      .export({ type: "sec1", format: "pem" })
      .toString();
    const { binarySecurityToken } = makeSelfSignedTestCert(privateKeyPem);

    const certDetails = parseX509CertificateDetails(binarySecurityToken);
    expect(certDetails.publicKeyDer.length).toBe(88);
    expect(certDetails.certificateSignature.length).toBeGreaterThanOrEqual(64);
    expect(/^\d+$/.test(certDetails.serialNumberDecimal)).toBe(true);

    const doc = makeFinalisedDocument({
      kind: "SIMPLIFIED",
      issueTime: "12:30:00",
      previousHash: ZATCA_GENESIS_PIH,
    });
    const unsignedXml = buildInvoiceXml(doc);
    const expectedHash = computeInvoiceHash(unsignedXml);

    const signed = signInvoiceXml(unsignedXml, {
      certificate: binarySecurityToken,
      privateKeyPem,
    });

    expect(signed.xmlHash).toBe(expectedHash);
    expect(computeInvoiceHash(signed.signedXml)).toBe(expectedHash);
    expect(canonicalizeInvoiceXml(signed.signedXml)).toBe(
      canonicalizeInvoiceXml(unsignedXml),
    );
    expect(signed.signedXml).toContain("<ext:UBLExtensions>");
    expect(signed.signedXml).toContain("<cac:Signature>");
    expect(extractQrFromXml(signed.signedXml)).toBe(signed.qrBase64);

    // Verify all 9 TLV tags are present in the simplified QR
    const qrTags = decodeTlvBytes(signed.qrBase64);
    expect(qrTags.map((t) => t.tag)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(qrTags[5].bytes.toString("utf8")).toBe(expectedHash);
    expect(qrTags[7].bytes.equals(certDetails.publicKeyDer)).toBe(true);
    expect(qrTags[8].bytes.equals(certDetails.certificateSignature)).toBe(true);

    // Verify SignedProperties digest matches ZATCA's exact template digest rule
    const spDigest = signed.signedXml.match(
      /URI="#xadesSignedProperties"[\s\S]*?<ds:DigestValue>([^<]+)<\/ds:DigestValue>/,
    )?.[1];
    expect(spDigest).toBeTruthy();
    const decodedHex = Buffer.from(spDigest!, "base64").toString("utf8");
    expect(decodedHex).toMatch(/^[0-9a-f]{64}$/);
  });

  it("renders a scannable SVG QR data URL and PDF vector QR from a ZATCA TLV Base64 string", () => {
    const qrBase64 = buildPhase1Qr({
      sellerName: "Northstar Arabia Trading Co.",
      vatNumber: "310123456700003",
      timestamp: "2026-12-25T12:30:00",
      invoiceTotal: "218.50",
      vatTotal: "28.50",
    });

    const matrix = buildQrMatrix(qrBase64);
    expect(matrix.size).toBeGreaterThanOrEqual(21);

    const svgDataUrl = resolveQrImageSource(qrBase64);
    expect(svgDataUrl).toBe(qrPayloadToSvgDataUrl(qrBase64));
    expect(svgDataUrl?.startsWith("data:image/svg+xml;utf8,")).toBe(true);

    const doc = makeFinalisedDocument({ qrBase64 });
    const model = buildInvoiceDocumentModel({
      numberLabel: doc.number,
      seller: doc.seller,
      customer: doc.customer,
      issueDate: doc.issueDate,
      supplyDate: doc.supplyDate,
      lines: doc.lines,
      kind: doc.kind,
      documentType: doc.documentType,
      qrBase64,
    });
    expect(model.qrImageSource).toBe(svgDataUrl);
    expect(model.qrPayload).toBe(qrBase64);

    // Render PDF with embedded vector QR code
    const generated = JSON.parse(
      execFileSync(
        process.execPath,
        [
          "--conditions=react-server",
          "--import",
          "tsx",
          "--input-type=module",
          "--eval",
          `
            const pdfMod = await import("./lib/document-pdf.ts");
            const render = pdfMod.renderCustomerDocumentPdf ?? pdfMod.default.renderCustomerDocumentPdf;
            const bytes = await render(${JSON.stringify(model)});
            console.log(JSON.stringify({ header: Buffer.from(bytes.slice(0, 5)).toString("utf8"), length: bytes.length }));
          `,
        ],
        { cwd: process.cwd(), encoding: "utf8" },
      ).trim(),
    );
    expect(generated.header).toBe("%PDF-");
    expect(generated.length).toBeGreaterThan(5000);
  });
});
