import { describe, expect, it } from "vitest";
import { allocateFiscalMetadata } from "../lib/compliance/finalisation";
import { sha256Base64, sha256Hex, verifyChain } from "../lib/compliance/hash";
import { makeDraftDocument } from "./fixtures";

const state = {
  egsUnitId: "egs_unit_01",
  lastCounter: 41,
  lastInvoiceHash: "GENESIS-HASH-BASE64",
};

describe("fiscal finalisation", () => {
  it("allocates a monotonic counter and freezes standard invoice metadata", () => {
    const now = new Date("2026-08-13T10:11:12.345Z");
    const draft = makeDraftDocument();
    const result = allocateFiscalMetadata(draft, state, now);

    expect(result.document).toMatchObject({
      counter: 42,
      previousHash: "GENESIS-HASH-BASE64",
      issueTime: "10:11:12Z",
      immutableAt: "2026-08-13T10:11:12.345Z",
      status: "CLEARANCE_PENDING",
    });
    expect(result.document.uuid).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(result.sequence).toEqual({ ...state, lastCounter: 42 });
    expect(Object.isFrozen(result.document)).toBe(true);
    expect(draft.status).toBe("DRAFT");
    expect(draft).not.toHaveProperty("counter");
    expect(draft).not.toHaveProperty("immutableAt");
  });

  it("routes simplified invoices to issuance instead of clearance", () => {
    const result = allocateFiscalMetadata(
      makeDraftDocument({ kind: "SIMPLIFIED", paymentMeans: undefined }),
      state,
      new Date("2026-08-13T10:11:12.000Z"),
    );

    expect(result.document.status).toBe("ISSUED");
  });

  it.each([
    makeDraftDocument({ status: "VALIDATED" }),
    makeDraftDocument({ immutableAt: "2026-08-13T00:00:00.000Z" }),
  ])("refuses to re-finalise a non-draft or immutable document", (document) => {
    expect(() => allocateFiscalMetadata(document, state)).toThrow(
      "Only an unfrozen draft can be finalised.",
    );
  });

  it("refuses allocation when compliance validation has errors", () => {
    const invalid = makeDraftDocument({
      seller: { ...makeDraftDocument().seller, vatNumber: "invalid" },
    });

    expect(() => allocateFiscalMetadata(invalid, state)).toThrow(
      "Document failed compliance validation: LOCAL-SELLER-VAT",
    );
  });
});

describe("hashing and previous-invoice chain verification", () => {
  it("matches the published SHA-256 vector for abc", () => {
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Base64("abc")).toBe(
      "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=",
    );
  });

  it("accepts an intact ordered chain", () => {
    const genesisHash = "GENESIS";
    const firstXml = '<Invoice id="1"/>';
    const secondXml = '<Invoice id="2"/>';
    const documents = [
      { previousHash: genesisHash, archivedXml: firstXml },
      { previousHash: sha256Base64(firstXml), archivedXml: secondXml },
    ];

    expect(verifyChain(documents, genesisHash)).toBe(true);
  });

  it("detects chain reordering, a forged previous hash, and archived XML tampering", () => {
    const genesisHash = "GENESIS";
    const firstXml = '<Invoice id="1"/>';
    const secondXml = '<Invoice id="2"/>';
    const intact = [
      { previousHash: genesisHash, archivedXml: firstXml },
      { previousHash: sha256Base64(firstXml), archivedXml: secondXml },
    ];

    expect(verifyChain([...intact].reverse(), genesisHash)).toBe(false);
    expect(
      verifyChain(
        [{ ...intact[0], previousHash: "FORGED" }, intact[1]],
        genesisHash,
      ),
    ).toBe(false);
    expect(
      verifyChain(
        [{ ...intact[0], archivedXml: '<Invoice id="tampered"/>' }, intact[1]],
        genesisHash,
      ),
    ).toBe(false);
  });
});
