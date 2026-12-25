import { randomUUID } from "node:crypto";
import type { FiscalDocument } from "../types";
import { validateFiscalDocument } from "./validator";

export interface SequenceState {
  egsUnitId: string;
  lastCounter: number;
  lastInvoiceHash: string;
}

/**
 * Pure allocation step used inside a SERIALIZABLE database transaction.
 * The caller must hold an exclusive row lock on the EGS unit and atomically
 * persist both the frozen document and the returned sequence state.
 */
export function allocateFiscalMetadata(
  document: FiscalDocument,
  state: SequenceState,
  now = new Date(),
) {
  if (document.immutableAt || document.status !== "DRAFT")
    throw new Error("Only an unfrozen draft can be finalised.");
  const errors = validateFiscalDocument(document).filter(
    (issue) => issue.severity === "ERROR",
  );
  if (errors.length)
    throw new Error(
      `Document failed compliance validation: ${errors.map((issue) => issue.code).join(", ")}`,
    );
  const counter = state.lastCounter + 1;
  const issueTime = now.toISOString().slice(11, 19) + "Z";
  const frozen = Object.freeze({
    ...document,
    uuid: randomUUID(),
    counter,
    previousHash: state.lastInvoiceHash,
    issueTime,
    immutableAt: now.toISOString(),
    status:
      document.kind === "STANDARD"
        ? ("CLEARANCE_PENDING" as const)
        : ("ISSUED" as const),
  });
  return { document: frozen, sequence: { ...state, lastCounter: counter } };
}
