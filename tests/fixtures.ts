import { customers, organisation } from "../lib/data";
import type { FiscalDocument } from "../lib/types";

export function makeDraftDocument(
  overrides: Partial<FiscalDocument> = {},
): FiscalDocument {
  return {
    id: "doc_test_001",
    number: "INV-2026-0001",
    kind: "STANDARD",
    documentType: "INVOICE",
    status: "DRAFT",
    seller: structuredClone(organisation),
    customer: structuredClone(customers[0]),
    issueDate: "2026-08-13",
    supplyDate: "2026-08-13",
    currency: "SAR",
    taxCurrency: "SAR",
    paymentMeans: "30",
    complianceVersion: "sandbox-candidate-v1",
    lines: [
      {
        id: "line_001",
        description: "Implementation & enablement",
        quantity: 2,
        unitCode: "PCE",
        unitPrice: 100,
        discount: 10,
        vatCategory: "S",
        vatRate: 15,
      },
    ],
    ...overrides,
  };
}

export function makeFinalisedDocument(
  overrides: Partial<FiscalDocument> = {},
): FiscalDocument {
  return makeDraftDocument({
    uuid: "68c337c2-a919-4fe4-9565-229406c4b32c",
    issueTime: "10:11:12Z",
    counter: 42,
    previousHash: "GENESIS-HASH-BASE64",
    immutableAt: "2026-08-13T10:11:12.000Z",
    status: "CLEARANCE_PENDING",
    ...overrides,
  });
}
