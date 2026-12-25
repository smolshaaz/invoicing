export interface TlvField {
  tag: number;
  value: string;
}

export interface TlvBinaryField {
  tag: number;
  value: string | Uint8Array;
}

export interface DecodedTlvField {
  tag: number;
  bytes: Buffer;
}

export interface Phase1QrInput {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  invoiceTotal: string;
  vatTotal: string;
}

export interface Phase2QrInput extends Phase1QrInput {
  /** Base64-encoded SHA-256 hash of canonicalized invoice XML (Tag 6) */
  invoiceHashBase64: string;
  /** Base64-encoded ECDSA signature of the invoice hash (Tag 7) */
  ecdsaSignatureBase64: string;
  /** Raw DER SubjectPublicKeyInfo bytes of the signing ECDSA public key (Tag 8) */
  publicKeyDer: Uint8Array;
  /** Raw CA signature bytes from the X.509 cryptographic stamp certificate (Tag 9, simplified invoices) */
  certificateSignature?: Uint8Array;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8");

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(base64, "base64");
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function wrapBuffer(slice: Uint8Array): Buffer {
  return typeof Buffer !== "undefined"
    ? Buffer.from(slice)
    : (new Uint8Array(slice) as unknown as Buffer);
}

export function encodeTlvBytes(fields: TlvBinaryField[]): string {
  const parts: Uint8Array[] = [];
  let totalLength = 0;
  for (const { tag, value } of fields) {
    const bytes =
      typeof value === "string" ? utf8Encoder.encode(value) : value;
    if (tag < 1 || tag > 255) throw new Error("TLV tags must fit in one byte.");
    if (bytes.length > 255)
      throw new Error(`TLV tag ${tag} exceeds 255 bytes.`);
    const chunk = new Uint8Array(2 + bytes.length);
    chunk[0] = tag;
    chunk[1] = bytes.length;
    chunk.set(bytes, 2);
    parts.push(chunk);
    totalLength += chunk.length;
  }
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.length;
  }
  return bytesToBase64(combined);
}

export function decodeTlvBytes(base64: string): DecodedTlvField[] {
  const bytes = base64ToBytes(base64);
  const fields: DecodedTlvField[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    if (offset + 2 > bytes.length) {
      throw new Error("Truncated TLV header.");
    }
    const tag = bytes[offset++];
    const length = bytes[offset++];
    if (offset + length > bytes.length) {
      throw new Error(`Truncated TLV value for tag ${tag}.`);
    }
    fields.push({
      tag,
      bytes: wrapBuffer(bytes.subarray(offset, offset + length)),
    });
    offset += length;
  }
  return fields;
}

export function encodeTlv(fields: TlvField[]): string {
  return encodeTlvBytes(fields);
}

export function decodeTlv(base64: string): TlvField[] {
  return decodeTlvBytes(base64).map(({ tag, bytes }) => ({
    tag,
    value: utf8Decoder.decode(bytes),
  }));
}

export function buildPhase1Qr(input: Phase1QrInput): string {
  return encodeTlvBytes([
    { tag: 1, value: input.sellerName },
    { tag: 2, value: input.vatNumber },
    { tag: 3, value: input.timestamp },
    { tag: 4, value: input.invoiceTotal },
    { tag: 5, value: input.vatTotal },
  ]);
}

export function buildPhase2Qr(input: Phase2QrInput): string {
  const fields: TlvBinaryField[] = [
    { tag: 1, value: input.sellerName },
    { tag: 2, value: input.vatNumber },
    { tag: 3, value: input.timestamp },
    { tag: 4, value: input.invoiceTotal },
    { tag: 5, value: input.vatTotal },
    { tag: 6, value: input.invoiceHashBase64 },
    { tag: 7, value: input.ecdsaSignatureBase64 },
    { tag: 8, value: input.publicKeyDer },
  ];
  if (input.certificateSignature && input.certificateSignature.length > 0) {
    fields.push({ tag: 9, value: input.certificateSignature });
  }
  return encodeTlvBytes(fields);
}
