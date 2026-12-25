import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";

export type ZatcaCsrEnvironment =
  | "developer-portal"
  | "simulation"
  | "production";

export interface ZatcaCsrInput {
  environment: ZatcaCsrEnvironment;
  commonName: string;
  organizationName: string;
  organizationUnitName: string;
  vatNumber: string;
  serialNumber?: string;
  /** 4-digit bitmask: Standard(1/0), Simplified(1/0), 0, 0 — default "1100" for both */
  invoiceType?: "1100" | "1000" | "0100";
  locationAddress: string;
  businessCategory: string;
}

export interface GeneratedZatcaCsr {
  privateKeyPem: string;
  publicKeyPem: string;
  csrPem: string;
  /** Base64-encoded UTF-8 PEM CSR string expected by ZATCA /compliance */
  csrBase64: string;
  serialNumber: string;
  templateName: string;
}

const TEMPLATE_BY_ENV: Record<ZatcaCsrEnvironment, string> = {
  "developer-portal": "TSTZATCA-Code-Signing",
  simulation: "PREZATCA-Code-Signing",
  production: "ZATCA-Code-Signing",
};

// Minimal ASN.1 DER encoders for PKCS#10 CSRs (RFC 2986) without openssl/Java binaries.
function derLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length]);
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derSequence(items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}

function derInteger(value: number): Buffer {
  return derTag(0x02, Buffer.from([value]));
}

function derOctetString(content: Buffer): Buffer {
  return derTag(0x04, content);
}

function derBitString(content: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), content]));
}

function derPrintableString(value: string): Buffer {
  return derTag(0x13, Buffer.from(value, "ascii"));
}

function derUtf8String(value: string): Buffer {
  return derTag(0x0c, Buffer.from(value, "utf8"));
}

function derOid(oid: string): Buffer {
  const parts = oid.split(".").map(Number);
  const bytes: number[] = [40 * parts[0] + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let n = parts[i];
    const encoded: number[] = [n & 0x7f];
    n >>>= 7;
    while (n > 0) {
      encoded.unshift((n & 0x7f) | 0x80);
      n >>>= 7;
    }
    bytes.push(...encoded);
  }
  return derTag(0x06, Buffer.from(bytes));
}

function derRdn(oid: string, value: string, printable = false): Buffer {
  return derSet([
    derSequence([
      derOid(oid),
      printable ? derPrintableString(value) : derUtf8String(value),
    ]),
  ]);
}

function derExtension(oid: string, valueDer: Buffer): Buffer {
  return derSequence([derOid(oid), derOctetString(valueDer)]);
}

function toPem(label: string, der: Buffer): string {
  const base64 = der.toString("base64");
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

/**
 * Generates an ECDSA secp256k1 key pair and a ZATCA Phase 2 compliant PKCS#10 CSR
 * entirely in Node.js (no OpenSSL CLI or Java SDK required).
 */
export function generateZatcaCsr(input: ZatcaCsrInput): GeneratedZatcaCsr {
  if (!/^3\d{13}3$/.test(input.vatNumber)) {
    throw new Error(
      "VAT number must be a 15-digit Saudi VAT number starting and ending with 3.",
    );
  }

  const templateName = TEMPLATE_BY_ENV[input.environment];
  const serialNumber =
    input.serialNumber?.trim() || `1-Invoicing|2-EGS1|3-${randomUUID()}`;
  const invoiceType = input.invoiceType ?? "1100";

  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "secp256k1",
  });

  const privateKeyPem = privateKey
    .export({ type: "sec1", format: "pem" })
    .toString();
  const publicKeyPem = publicKey
    .export({ type: "spki", format: "pem" })
    .toString();
  const spkiDer = publicKey.export({ type: "spki", format: "der" }) as Buffer;

  // Subject DN: C=SA, OU=..., O=..., CN=...
  const subject = derSequence([
    derRdn("2.5.4.6", "SA", true),
    derRdn("2.5.4.11", input.organizationUnitName.trim()),
    derRdn("2.5.4.10", input.organizationName.trim()),
    derRdn("2.5.4.3", input.commonName.trim()),
  ]);

  // SubjectAltName dirName (ZATCA Phase 2 required fields)
  const altDirName = derSequence([
    derRdn("2.5.4.4", serialNumber), // SN
    derRdn("0.9.2342.19200300.100.1.1", input.vatNumber), // UID
    derRdn("2.5.4.12", invoiceType), // title
    derRdn("2.5.4.26", input.locationAddress.trim() || "Riyadh"), // registeredAddress
    derRdn("2.5.4.15", input.businessCategory.trim() || "Services"), // businessCategory
  ]);
  // GeneralNames ::= SEQUENCE OF GeneralName; directoryName is [4] EXPLICIT Name
  const sanValue = derSequence([derTag(0xa4, altDirName)]);

  const extensions = derSequence([
    derExtension("1.3.6.1.4.1.311.20.2", derPrintableString(templateName)),
    derExtension("2.5.29.17", sanValue),
  ]);

  // extensionRequest (1.2.840.113549.1.9.14) inside [0] IMPLICIT Attributes
  const extensionRequestAttr = derSequence([
    derOid("1.2.840.113549.1.9.14"),
    derSet([extensions]),
  ]);
  const attributes = derTag(0xa0, extensionRequestAttr);

  const certificationRequestInfo = derSequence([
    derInteger(0),
    subject,
    spkiDer,
    attributes,
  ]);

  // Sign CertificationRequestInfo with ECDSA-SHA256
  const signer = createSign("sha256");
  signer.update(certificationRequestInfo);
  signer.end();
  const signatureDer = signer.sign(privateKey);

  // ecdsa-with-SHA256 (1.2.840.10045.4.3.2), no NULL param per RFC 5758
  const signatureAlgorithm = derSequence([derOid("1.2.840.10045.4.3.2")]);
  const csrDer = derSequence([
    certificationRequestInfo,
    signatureAlgorithm,
    derBitString(signatureDer),
  ]);

  const csrPem = toPem("CERTIFICATE REQUEST", csrDer);
  const csrBase64 = Buffer.from(csrPem, "utf8").toString("base64");

  return {
    privateKeyPem,
    publicKeyPem,
    csrPem,
    csrBase64,
    serialNumber,
    templateName,
  };
}
