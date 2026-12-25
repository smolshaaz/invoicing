import { createHash } from "node:crypto";

export const sha256Hex = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export const sha256Base64 = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("base64");

/** Local raw-byte chain helper. This is not ZATCA's canonical invoice-hash transform. */
export function verifyChain(
  documents: Array<{ previousHash: string; archivedXml: string }>,
  genesisHash: string,
) {
  let expected = genesisHash;
  for (const document of documents) {
    if (document.previousHash !== expected) return false;
    expected = sha256Base64(document.archivedXml);
  }
  return true;
}
