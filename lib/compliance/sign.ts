import {
  createHash,
  createPrivateKey,
  createSign,
  createVerify,
  X509Certificate,
} from "node:crypto";
import { create } from "xmlbuilder2";
import { buildPhase2Qr } from "./tlv";

export interface SigningCredentials {
  /**
   * Either the raw ZATCA binarySecurityToken (base64 of base64 DER cert),
   * a base64 DER certificate, or a PEM X.509 certificate.
   */
  certificate: string;
  /** ECDSA secp256k1 private key in PEM format */
  privateKeyPem: string;
}

export interface SignedInvoiceResult {
  signedXml: string;
  xmlHash: string;
  qrBase64: string;
  signatureBase64: string;
  signingTime: string;
}

export interface ParsedX509Certificate {
  /** Clean single-line base64 of the DER certificate (no PEM headers/newlines) */
  certBase64: string;
  /** PEM string */
  certPem: string;
  /** Base64(hex(SHA256(certBase64))) per ZATCA XAdES CertDigest spec */
  certDigestBase64: string;
  /** RFC 4514 issuer name ordered CN=..., DC=..., DC=... */
  issuerName: string;
  /** Decimal certificate serial number string */
  serialNumberDecimal: string;
  /** DER SubjectPublicKeyInfo bytes (88 bytes for secp256k1) for QR Tag 8 */
  publicKeyDer: Buffer;
  /** Raw CA signature bytes from X.509 Certificate.signatureValue for QR Tag 9 */
  certificateSignature: Buffer;
  validFrom: string;
  validTo: string;
}

const NS_DS = "http://www.w3.org/2000/09/xmldsig#";
const NS_XADES = "http://uri.etsi.org/01903/v1.3.2#";
const NS_EXT =
  "urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2";
const NS_SIG =
  "urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2";
const NS_SAC =
  "urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2";
const NS_SBC =
  "urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2";

// Minimal DER reader to extract the outer X.509 Certificate.signatureValue BIT STRING.
function readDerElement(buf: Buffer, offset: number) {
  const tag = buf[offset];
  let lenByte = buf[offset + 1];
  let headerLen = 2;
  let contentLen = lenByte;
  if (lenByte & 0x80) {
    const count = lenByte & 0x7f;
    contentLen = 0;
    for (let i = 0; i < count; i++) {
      contentLen = (contentLen << 8) | buf[offset + 2 + i];
    }
    headerLen = 2 + count;
  }
  const start = offset + headerLen;
  const end = start + contentLen;
  return { tag, start, end, totalEnd: end };
}

function extractCertificateSignatureBytes(certDer: Buffer): Buffer {
  const outer = readDerElement(certDer, 0); // Certificate SEQUENCE
  const tbs = readDerElement(certDer, outer.start); // tbsCertificate
  const sigAlg = readDerElement(certDer, tbs.totalEnd); // signatureAlgorithm
  const sigVal = readDerElement(certDer, sigAlg.totalEnd); // signatureValue BIT STRING
  if (sigVal.tag !== 0x03) {
    throw new Error("Expected BIT STRING for X.509 certificate signatureValue.");
  }
  // Skip first byte (number of unused bits, always 0x00 for ECDSA DER signature).
  return Buffer.from(certDer.subarray(sigVal.start + 1, sigVal.end));
}

function normalizeCertToBase64Der(input: string): string {
  const trimmed = input.trim();
  if (trimmed.includes("BEGIN CERTIFICATE")) {
    return trimmed
      .replace(/-----BEGIN CERTIFICATE-----/g, "")
      .replace(/-----END CERTIFICATE-----/g, "")
      .replace(/\s+/g, "");
  }
  // ZATCA's binarySecurityToken is base64(asciiBase64Der) or base64(pem).
  const firstDecode = Buffer.from(trimmed, "base64");
  if (firstDecode[0] === 0x30) {
    // Already single-layer base64 DER.
    return trimmed.replace(/\s+/g, "");
  }
  const asUtf8 = firstDecode.toString("utf8").trim();
  if (asUtf8.includes("BEGIN CERTIFICATE")) {
    return asUtf8
      .replace(/-----BEGIN CERTIFICATE-----/g, "")
      .replace(/-----END CERTIFICATE-----/g, "")
      .replace(/\s+/g, "");
  }
  const secondDecode = Buffer.from(asUtf8, "base64");
  if (secondDecode[0] === 0x30) {
    return asUtf8.replace(/\s+/g, "");
  }
  throw new Error("Unrecognized X.509 certificate encoding.");
}

export function parseX509CertificateDetails(
  certificate: string,
): ParsedX509Certificate {
  const certBase64 = normalizeCertToBase64Der(certificate);
  const certDer = Buffer.from(certBase64, "base64");
  const lines = certBase64.match(/.{1,64}/g) ?? [];
  const certPem = `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----\n`;

  const x509 = new X509Certificate(certDer);

  // ZATCA XAdES CertDigest hashes the UTF-8 base64 string (no PEM headers),
  // encodes the digest as lowercase hex, then base64-encodes that hex string.
  const certSha256Hex = createHash("sha256")
    .update(certBase64, "utf8")
    .digest("hex");
  const certDigestBase64 = Buffer.from(certSha256Hex, "utf8").toString(
    "base64",
  );

  // Node's X509Certificate.issuer uses newline-separated RDN lines from root to leaf;
  // ZATCA expects RFC 4514 reverse order separated by ", " (e.g. CN=..., DC=..., DC=...).
  const issuerParts = x509.issuer
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .reverse();
  const issuerName = issuerParts.join(", ");

  const serialHex = x509.serialNumber.replace(/[^0-9a-fA-F]/g, "");
  const serialNumberDecimal = BigInt(`0x${serialHex}`).toString(10);

  const publicKeyDer = x509.publicKey.export({
    type: "spki",
    format: "der",
  }) as Buffer;
  const certificateSignature = extractCertificateSignatureBytes(certDer);

  return {
    certBase64,
    certPem,
    certDigestBase64,
    issuerName,
    serialNumberDecimal,
    publicKeyDer,
    certificateSignature,
    validFrom: x509.validFrom,
    validTo: x509.validTo,
  };
}

// --- W3C Canonical XML 1.1 (C14N 1.1) serializer over xmlbuilder2's DOM ---

function escapeXmlText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#xD;");
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#x9;")
    .replace(/\n/g, "&#xA;")
    .replace(/\r/g, "&#xD;");
}

interface DomAttr {
  name: string;
  value: string;
  namespaceURI?: string | null;
  localName?: string;
}

interface DomNode {
  nodeType: number;
  nodeName: string;
  localName?: string;
  prefix?: string | null;
  namespaceURI?: string | null;
  nodeValue?: string | null;
  attributes?: Iterable<DomAttr> & { length?: number };
  childNodes?: Iterable<DomNode>;
  textContent?: string | null;
}

function shouldExcludeZatcaNode(node: DomNode): boolean {
  if (node.nodeType !== 1) return false;
  const local = node.localName || node.nodeName.split(":").pop();
  if (
    local === "UBLExtensions" &&
    (node.namespaceURI === NS_EXT || node.nodeName === "ext:UBLExtensions")
  ) {
    return true;
  }
  if (
    local === "Signature" &&
    (node.namespaceURI ===
      "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" ||
      node.nodeName === "cac:Signature")
  ) {
    return true;
  }
  if (local === "AdditionalDocumentReference") {
    for (const child of node.childNodes ?? []) {
      const childLocal = child.localName || child.nodeName.split(":").pop();
      if (
        child.nodeType === 1 &&
        childLocal === "ID" &&
        child.textContent?.trim() === "QR"
      ) {
        return true;
      }
    }
  }
  return false;
}

function serializeC14nNode(
  node: DomNode,
  inScopeNs: Map<string, string>,
  applyZatcaExclusions: boolean,
): string {
  if (node.nodeType === 3 || node.nodeType === 4) {
    return escapeXmlText(node.nodeValue ?? "");
  }
  if (node.nodeType !== 1) {
    return "";
  }
  if (applyZatcaExclusions && shouldExcludeZatcaNode(node)) {
    return "";
  }

  const nextNs = new Map(inScopeNs);
  const nsDecls: Array<[string, string]> = [];
  const regularAttrs: Array<{
    ns: string;
    local: string;
    name: string;
    value: string;
  }> = [];

  for (const attr of node.attributes ?? []) {
    if (attr.name === "xmlns") {
      if (inScopeNs.get("") !== attr.value) {
        nsDecls.push(["", attr.value]);
        nextNs.set("", attr.value);
      }
    } else if (attr.name.startsWith("xmlns:")) {
      const prefix = attr.name.slice(6);
      if (inScopeNs.get(prefix) !== attr.value) {
        nsDecls.push([prefix, attr.value]);
        nextNs.set(prefix, attr.value);
      }
    } else {
      regularAttrs.push({
        ns: attr.namespaceURI || "",
        local: attr.localName || attr.name,
        name: attr.name,
        value: attr.value,
      });
    }
  }

  nsDecls.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  regularAttrs.sort((a, b) => {
    if (a.ns !== b.ns) return a.ns < b.ns ? -1 : 1;
    return a.local < b.local ? -1 : a.local > b.local ? 1 : 0;
  });

  let out = `<${node.nodeName}`;
  for (const [prefix, uri] of nsDecls) {
    const attrName = prefix ? `xmlns:${prefix}` : "xmlns";
    out += ` ${attrName}="${escapeXmlAttr(uri)}"`;
  }
  for (const attr of regularAttrs) {
    out += ` ${attr.name}="${escapeXmlAttr(attr.value)}"`;
  }
  out += ">";

  for (const child of node.childNodes ?? []) {
    out += serializeC14nNode(child, nextNs, applyZatcaExclusions);
  }

  out += `</${node.nodeName}>`;
  return out;
}

/**
 * Applies ZATCA's canonicalization transform (C14N 1.1 excluding UBLExtensions,
 * cac:Signature, and QR AdditionalDocumentReference).
 */
export function canonicalizeInvoiceXml(xml: string): string {
  const doc = create(xml).doc();
  const root = doc.root().node as unknown as DomNode;
  return serializeC14nNode(root, new Map(), true);
}

/**
 * Computes ZATCA's official canonical SHA-256 invoice hash (Base64-encoded 32 bytes).
 */
export function computeInvoiceHash(xml: string): string {
  const canonical = canonicalizeInvoiceXml(xml);
  return createHash("sha256").update(canonical, "utf8").digest("base64");
}

function escapeXmlEntity(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function extractInvoiceFieldsForQr(xml: string) {
  const getTag = (pattern: RegExp, label: string): string => {
    const match = xml.match(pattern);
    if (!match?.[1]) {
      throw new Error(`Cannot build QR code: missing ${label} in invoice XML.`);
    }
    return match[1].trim();
  };

  const unescape = (s: string) =>
    s
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");

  const supplierSection =
    xml.match(
      /<cac:AccountingSupplierParty>[\s\S]*?<\/cac:AccountingSupplierParty>/,
    )?.[0] ?? "";
  const sellerName = unescape(
    getTag(
      /<cbc:RegistrationName[^>]*>([^<]+)<\/cbc:RegistrationName>/,
      "seller RegistrationName",
    ).replace(/^/, ""),
  );
  // Ensure we extract from supplier section specifically.
  const supplierNameMatch = supplierSection.match(
    /<cbc:RegistrationName[^>]*>([^<]+)<\/cbc:RegistrationName>/,
  );
  const supplierVatMatch = supplierSection.match(
    /<cbc:CompanyID[^>]*>([^<]+)<\/cbc:CompanyID>/,
  );
  if (!supplierNameMatch?.[1] || !supplierVatMatch?.[1]) {
    throw new Error(
      "Cannot build QR code: missing seller RegistrationName or VAT CompanyID.",
    );
  }

  const issueDate = getTag(
    /<cbc:IssueDate[^>]*>([^<]+)<\/cbc:IssueDate>/,
    "IssueDate",
  );
  const issueTime = getTag(
    /<cbc:IssueTime[^>]*>([^<]+)<\/cbc:IssueTime>/,
    "IssueTime",
  );
  const invoiceTypeCodeMatch = xml.match(
    /<cbc:InvoiceTypeCode[^>]*\bname="([^"]+)"[^>]*>/,
  );
  const isSimplified = (invoiceTypeCodeMatch?.[1] ?? "").startsWith("02");

  const monetarySection =
    xml.match(
      /<cac:LegalMonetaryTotal>[\s\S]*?<\/cac:LegalMonetaryTotal>/,
    )?.[0] ?? "";
  const totalMatch = monetarySection.match(
    /<cbc:TaxInclusiveAmount[^>]*>([^<]+)<\/cbc:TaxInclusiveAmount>/,
  );
  if (!totalMatch?.[1]) {
    throw new Error("Cannot build QR code: missing TaxInclusiveAmount.");
  }

  // First document-level TaxTotal/TaxAmount (before LegalMonetaryTotal).
  const beforeMonetary = xml.split("<cac:LegalMonetaryTotal>")[0] ?? xml;
  const taxMatches = [
    ...beforeMonetary.matchAll(
      /<cac:TaxTotal>\s*<cbc:TaxAmount[^>]*>([^<]+)<\/cbc:TaxAmount>/g,
    ),
  ];
  const vatTotal = taxMatches[0]?.[1]?.trim();
  if (!vatTotal) {
    throw new Error("Cannot build QR code: missing document TaxAmount.");
  }

  const timestamp = `${issueDate}T${issueTime}`;

  return {
    sellerName: unescape(supplierNameMatch[1].trim()) || sellerName,
    vatNumber: supplierVatMatch[1].trim(),
    timestamp,
    invoiceTotal: totalMatch[1].trim(),
    vatTotal,
    isSimplified,
  };
}

function buildSignedPropertiesBlock(
  signingTime: string,
  cert: ParsedX509Certificate,
): string {
  // Exact indentation & attribute ordering expected by ZATCA's XAdES validator.
  return (
    `<xades:SignedProperties xmlns:xades="${NS_XADES}" Id="xadesSignedProperties">\n` +
    `                                    <xades:SignedSignatureProperties>\n` +
    `                                        <xades:SigningTime>${signingTime}</xades:SigningTime>\n` +
    `                                        <xades:SigningCertificate>\n` +
    `                                            <xades:Cert>\n` +
    `                                                <xades:CertDigest>\n` +
    `                                                    <ds:DigestMethod xmlns:ds="${NS_DS}" Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>\n` +
    `                                                    <ds:DigestValue xmlns:ds="${NS_DS}">${cert.certDigestBase64}</ds:DigestValue>\n` +
    `                                                </xades:CertDigest>\n` +
    `                                                <xades:IssuerSerial>\n` +
    `                                                    <ds:X509IssuerName xmlns:ds="${NS_DS}">${escapeXmlEntity(cert.issuerName)}</ds:X509IssuerName>\n` +
    `                                                    <ds:X509SerialNumber xmlns:ds="${NS_DS}">${cert.serialNumberDecimal}</ds:X509SerialNumber>\n` +
    `                                                </xades:IssuerSerial>\n` +
    `                                            </xades:Cert>\n` +
    `                                        </xades:SigningCertificate>\n` +
    `                                    </xades:SignedSignatureProperties>\n` +
    `                                </xades:SignedProperties>`
  );
}

function buildUblExtensionsXml(params: {
  invoiceHashBase64: string;
  signedPropertiesDigestBase64: string;
  signatureBase64: string;
  certBase64: string;
  signingTime: string;
  cert: ParsedX509Certificate;
}): string {
  const {
    invoiceHashBase64,
    signedPropertiesDigestBase64,
    signatureBase64,
    certBase64,
    signingTime,
    cert,
  } = params;

  return (
    `<ext:UBLExtensions>` +
    `<ext:UBLExtension>` +
    `<ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>` +
    `<ext:ExtensionContent>` +
    `<sig:UBLDocumentSignatures xmlns:sig="${NS_SIG}" xmlns:sac="${NS_SAC}" xmlns:sbc="${NS_SBC}">` +
    `<sac:SignatureInformation>` +
    `<cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>` +
    `<sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>` +
    `<ds:Signature xmlns:ds="${NS_DS}" Id="signature">` +
    `<ds:SignedInfo>` +
    `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2006/12/xml-c14n11"/>` +
    `<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"/>` +
    `<ds:Reference Id="invoiceSignedData" URI="">` +
    `<ds:Transforms>` +
    `<ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">` +
    `<ds:XPath>not(//ancestor-or-self::ext:UBLExtensions)</ds:XPath>` +
    `</ds:Transform>` +
    `<ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">` +
    `<ds:XPath>not(//ancestor-or-self::cac:Signature)</ds:XPath>` +
    `</ds:Transform>` +
    `<ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">` +
    `<ds:XPath>not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])</ds:XPath>` +
    `</ds:Transform>` +
    `<ds:Transform Algorithm="http://www.w3.org/2006/12/xml-c14n11"/>` +
    `</ds:Transforms>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>` +
    `<ds:DigestValue>${invoiceHashBase64}</ds:DigestValue>` +
    `</ds:Reference>` +
    `<ds:Reference Type="http://www.w3.org/2000/09/xmldsig#SignatureProperties" URI="#xadesSignedProperties">` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>` +
    `<ds:DigestValue>${signedPropertiesDigestBase64}</ds:DigestValue>` +
    `</ds:Reference>` +
    `</ds:SignedInfo>` +
    `<ds:SignatureValue>${signatureBase64}</ds:SignatureValue>` +
    `<ds:KeyInfo>` +
    `<ds:X509Data>` +
    `<ds:X509Certificate>${certBase64}</ds:X509Certificate>` +
    `</ds:X509Data>` +
    `</ds:KeyInfo>` +
    `<ds:Object>` +
    `<xades:QualifyingProperties xmlns:xades="${NS_XADES}" Target="signature">` +
    `<xades:SignedProperties Id="xadesSignedProperties">\n` +
    `                                    <xades:SignedSignatureProperties>\n` +
    `                                        <xades:SigningTime>${signingTime}</xades:SigningTime>\n` +
    `                                        <xades:SigningCertificate>\n` +
    `                                            <xades:Cert>\n` +
    `                                                <xades:CertDigest>\n` +
    `                                                    <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>\n` +
    `                                                    <ds:DigestValue>${cert.certDigestBase64}</ds:DigestValue>\n` +
    `                                                </xades:CertDigest>\n` +
    `                                                <xades:IssuerSerial>\n` +
    `                                                    <ds:X509IssuerName>${escapeXmlEntity(cert.issuerName)}</ds:X509IssuerName>\n` +
    `                                                    <ds:X509SerialNumber>${cert.serialNumberDecimal}</ds:X509SerialNumber>\n` +
    `                                                </xades:IssuerSerial>\n` +
    `                                            </xades:Cert>\n` +
    `                                        </xades:SigningCertificate>\n` +
    `                                    </xades:SignedSignatureProperties>\n` +
    `                                </xades:SignedProperties>` +
    `</xades:QualifyingProperties>` +
    `</ds:Object>` +
    `</ds:Signature>` +
    `</sac:SignatureInformation>` +
    `</sig:UBLDocumentSignatures>` +
    `</ext:ExtensionContent>` +
    `</ext:UBLExtension>` +
    `</ext:UBLExtensions>`
  );
}

/**
 * Signs an unsigned UBL 2.1 invoice XML in pure Node.js using ZATCA Phase 2
 * canonicalization (C14N 1.1), ECDSA-SHA256 (secp256k1), XAdES-BES, and
 * 9-tag Phase 2 TLV QR code generation.
 */
export function signInvoiceXml(
  unsignedXml: string,
  credentials: SigningCredentials,
  options?: { signingTime?: string },
): SignedInvoiceResult {
  const cert = parseX509CertificateDetails(credentials.certificate);
  const privateKey = createPrivateKey(credentials.privateKeyPem);

  // 1. Canonicalize XML (excluding UBLExtensions, cac:Signature, QR) and hash.
  const canonicalXml = canonicalizeInvoiceXml(unsignedXml);
  const invoiceHashBytes = createHash("sha256")
    .update(canonicalXml, "utf8")
    .digest();
  const invoiceHashBase64 = invoiceHashBytes.toString("base64");

  // 2. ECDSA-SHA256 signature over the canonical invoice XML (equivalently, signing invoiceHashBytes).
  const signer = createSign("sha256");
  signer.update(canonicalXml, "utf8");
  signer.end();
  const signatureDer = signer.sign(privateKey);
  const signatureBase64 = signatureDer.toString("base64");

  // 3. Build XAdES SignedProperties and compute ZATCA's base64(hex(sha256(SignedProperties))).
  // ZATCA's server hashes this exact template verbatim (including self-closing ds:DigestMethod).
  const signingTime =
    options?.signingTime ??
    new Date().toISOString().replace(/\.\d{3}Z$/, "");
  const signedPropsXml = buildSignedPropertiesBlock(signingTime, cert);
  const signedPropsSha256Hex = createHash("sha256")
    .update(signedPropsXml, "utf8")
    .digest("hex");
  const signedPropertiesDigestBase64 = Buffer.from(
    signedPropsSha256Hex,
    "utf8",
  ).toString("base64");

  // 4. Build Phase 2 QR code (Tags 1–9 for simplified, Tags 1–8 for standard;
  //    for standard invoices ZATCA replaces the QR with its own stamp on clearance).
  const qrFields = extractInvoiceFieldsForQr(unsignedXml);
  const qrBase64 = buildPhase2Qr({
    sellerName: qrFields.sellerName,
    vatNumber: qrFields.vatNumber,
    timestamp: qrFields.timestamp,
    invoiceTotal: qrFields.invoiceTotal,
    vatTotal: qrFields.vatTotal,
    invoiceHashBase64,
    ecdsaSignatureBase64: signatureBase64,
    publicKeyDer: cert.publicKeyDer,
    certificateSignature: qrFields.isSimplified
      ? cert.certificateSignature
      : undefined,
  });

  // 5. Strip any existing UBLExtensions, cac:Signature, or QR AdditionalDocumentReference
  //    before injecting fresh ones in strict UBL 2.1 XSD element order.
  let cleaned = unsignedXml
    .replace(/<ext:UBLExtensions>[\s\S]*?<\/ext:UBLExtensions>/g, "")
    .replace(/<cac:Signature>[\s\S]*?<\/cac:Signature>/g, "")
    .replace(
      /<cac:AdditionalDocumentReference>\s*<cbc:ID>QR<\/cbc:ID>[\s\S]*?<\/cac:AdditionalDocumentReference>/g,
      "",
    );

  // Ensure xmlns:ext is present on <Invoice ...>.
  if (!/xmlns:ext=/.test(cleaned)) {
    cleaned = cleaned.replace(
      /<Invoice\b([^>]*)>/,
      `<Invoice$1 xmlns:ext="${NS_EXT}">`,
    );
  }

  const ublExtensions = buildUblExtensionsXml({
    invoiceHashBase64,
    signedPropertiesDigestBase64,
    signatureBase64,
    certBase64: cert.certBase64,
    signingTime,
    cert,
  });

  const qrElement =
    `<cac:AdditionalDocumentReference>` +
    `<cbc:ID>QR</cbc:ID>` +
    `<cac:Attachment>` +
    `<cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${qrBase64}</cbc:EmbeddedDocumentBinaryObject>` +
    `</cac:Attachment>` +
    `</cac:AdditionalDocumentReference>`;

  const cacSignature =
    `<cac:Signature>` +
    `<cbc:ID>urn:oasis:names:specification:ubl:signature:Invoice</cbc:ID>` +
    `<cbc:SignatureMethod>urn:oasis:names:specification:ubl:dsig:enveloped:xades</cbc:SignatureMethod>` +
    `</cac:Signature>`;

  // Inject UBLExtensions immediately after opening <Invoice ...>.
  let signedXml = cleaned.replace(/(<Invoice\b[^>]*>)/, `$1${ublExtensions}`);

  // Inject QR AdditionalDocumentReference and cac:Signature right before AccountingSupplierParty.
  signedXml = signedXml.replace(
    /<cac:AccountingSupplierParty>/,
    `${qrElement}${cacSignature}<cac:AccountingSupplierParty>`,
  );

  // 6. Self-verify canonical hash invariance and ECDSA signature.
  const verifyHash = computeInvoiceHash(signedXml);
  if (verifyHash !== invoiceHashBase64) {
    throw new Error(
      "Signed XML canonical hash verification failed (hash changed after embedding signature/QR).",
    );
  }
  const verifier = createVerify("sha256");
  verifier.update(canonicalizeInvoiceXml(signedXml), "utf8");
  verifier.end();
  if (!verifier.verify(cert.certPem, signatureDer)) {
    throw new Error(
      "Signed XML ECDSA verification failed (certificate public key does not match private key).",
    );
  }

  return {
    signedXml,
    xmlHash: invoiceHashBase64,
    qrBase64,
    signatureBase64,
    signingTime,
  };
}

export function extractHashFromXml(xml: string): string {
  const match = xml.match(
    /<ds:Reference[^>]*URI=""[^>]*>[\s\S]*?<ds:DigestValue>([^<]+)<\/ds:DigestValue>/,
  );
  return match ? match[1].trim() : "";
}

export function extractQrFromXml(xml: string): string {
  const match = xml.match(
    /<cbc:ID>QR<\/cbc:ID>\s*<cac:Attachment>\s*<cbc:EmbeddedDocumentBinaryObject[^>]*>([^<]+)<\/cbc:EmbeddedDocumentBinaryObject>/,
  );
  return match ? match[1].trim() : "";
}
