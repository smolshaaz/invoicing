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

export function encodeTlvBytes(fields: TlvBinaryField[]): string {
  const chunks = fields.map(({ tag, value }) => {
    const bytes =
      typeof value === "string"
        ? Buffer.from(value, "utf8")
        : Buffer.from(value);
    if (tag < 1 || tag > 255) throw new Error("TLV tags must fit in one byte.");
    if (bytes.length > 255)
      throw new Error(`TLV tag ${tag} exceeds 255 bytes.`);
    return Buffer.concat([Buffer.from([tag, bytes.length]), bytes]);
  });
  return Buffer.concat(chunks).toString("base64");
}

export function decodeTlvBytes(base64: string): DecodedTlvField[] {
  const buffer = Buffer.from(base64, "base64");
  const fields: DecodedTlvField[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    if (offset + 2 > buffer.length) {
      throw new Error("Truncated TLV header.");
    }
    const tag = buffer[offset++];
    const length = buffer[offset++];
    if (offset + length > buffer.length) {
      throw new Error(`Truncated TLV value for tag ${tag}.`);
    }
    fields.push({
      tag,
      bytes: Buffer.from(buffer.subarray(offset, offset + length)),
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
    value: bytes.toString("utf8"),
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
