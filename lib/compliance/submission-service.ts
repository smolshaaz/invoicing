import "server-only";

import type {
  SubmissionOutboxAttemptEvidence,
  SubmissionOutboxClaimInput,
  SubmissionOutboxRecord,
  SubmissionOutboxRetryOptions,
} from "../product-types";
import type {
  FatooraClient,
  FatooraOperation,
  FatooraSubmitResult,
} from "./fatoora";

export type SubmissionOperation = Extract<
  FatooraOperation,
  "clearance" | "reporting"
>;

type Awaitable<T> = T | Promise<T>;

/** Any structurally compatible FatooraClient can be injected. */
export type FatooraSubmitter = Pick<FatooraClient, "submit">;

export type FatooraSubmissionResponse =
  FatooraSubmitResult<"clearance"> | FatooraSubmitResult<"reporting">;

/**
 * Deliberately matches the durable outbox API without importing db.ts. A
 * different repository can drive the same worker as long as it preserves the
 * claim/owner contract.
 */
export interface SubmissionOutboxRepository {
  claimDueWork(
    input: SubmissionOutboxClaimInput,
  ): Awaitable<SubmissionOutboxRecord[]>;
  markSuccess(
    id: string,
    workerId: string,
    evidence?: SubmissionOutboxAttemptEvidence,
  ): Awaitable<unknown>;
  scheduleRetry(
    id: string,
    workerId: string,
    error: string,
    options?: SubmissionOutboxRetryOptions,
  ): Awaitable<unknown>;
  markPermanentFailure(
    id: string,
    workerId: string,
    error: string,
    evidence?: SubmissionOutboxAttemptEvidence,
  ): Awaitable<unknown>;
}

export type SubmissionFailureCode =
  | "ARTIFACT_NOT_SUBMITTABLE"
  | "OUTBOX_OPERATION_MISMATCH"
  | "OUTBOX_NOT_CLAIMED"
  | "TRANSPORT_ERROR"
  | "FATOORA_TEMPORARY_FAILURE"
  | "FATOORA_REJECTION"
  | "FATOORA_AUTHORIZATION_FAILURE"
  | "AMBIGUOUS_FATOORA_RESPONSE"
  | "SUBMISSION_CONFIGURATION_ERROR"
  | "MAX_ATTEMPTS_EXHAUSTED";

export interface SubmissionRequestEvidence {
  schemaVersion: 1;
  submitted: boolean;
  operation: SubmissionOperation;
  documentKind: "STANDARD" | "SIMPLIFIED";
  invoiceId: string;
  uuid: string;
  invoiceHash: string;
  idempotencyKey: string;
  artifactStage: "SIGNED";
  hashSource: "OFFICIAL_SDK";
  signatureVerified: true;
}

export type SubmissionEvidenceOutcome =
  | "SUCCESS"
  | "RETRY"
  | "OFFICIAL_REJECTION"
  | "LOCAL_FAILURE"
  | "CONFIGURATION_FAILURE"
  | "AMBIGUOUS";

export interface SubmissionResponseEvidence {
  schemaVersion: 1;
  outcome: SubmissionEvidenceOutcome;
  officialRejection: boolean;
  invoiceStatus:
    | "CLEARED"
    | "REPORTED"
    | "CLEARANCE_PENDING"
    | "REPORTING_PENDING"
    | "REJECTED"
    | null;
  code: SubmissionFailureCode | null;
  error: string | null;
  processedAt: string;
  received: boolean;
  httpStatus: number | null;
  requestId: string | null;
  environment: "developer-portal" | "simulation" | "production" | null;
  clearanceStatus: string | null;
  reportingStatus: string | null;
  clearedInvoice: string | null;
  validationResults: unknown | null;
  clientError: {
    code: string;
    message: string;
    retryable: boolean;
    details: unknown | null;
  } | null;
  rawBody: unknown | null;
}

export interface SubmissionPersistenceEvidence extends SubmissionOutboxAttemptEvidence {
  request: SubmissionRequestEvidence;
  response: SubmissionResponseEvidence;
}

interface SubmissionResultBase {
  outboxId: string;
  invoiceId: string;
  operation: SubmissionOperation;
  attempt: number;
  processedAt: string;
  request: SubmissionRequestEvidence;
}

export interface SubmissionSuccessResult extends SubmissionResultBase {
  action: "MARK_SUCCESS";
  invoiceStatus: "CLEARED" | "REPORTED";
  response: FatooraSubmissionResponse;
}

export interface SubmissionRetryResult extends SubmissionResultBase {
  action: "SCHEDULE_RETRY";
  invoiceStatus: "CLEARANCE_PENDING" | "REPORTING_PENDING";
  code: "TRANSPORT_ERROR" | "FATOORA_TEMPORARY_FAILURE";
  error: string;
  response?: FatooraSubmissionResponse;
  retry: {
    at: string;
    baseDelayMs: number;
    maxDelayMs: number;
  };
}

export interface SubmissionPermanentFailureResult extends SubmissionResultBase {
  action: "MARK_PERMANENT_FAILURE";
  /**
   * Null means no official document rejection occurred (for example, bad
   * credentials or an unsafe local artifact). Do not label those invoices as
   * ZATCA-rejected.
   */
  invoiceStatus: "REJECTED" | null;
  code: Exclude<
    SubmissionFailureCode,
    "TRANSPORT_ERROR" | "FATOORA_TEMPORARY_FAILURE"
  >;
  error: string;
  response?: FatooraSubmissionResponse;
}

export type SubmissionPersistenceResult =
  | SubmissionSuccessResult
  | SubmissionRetryResult
  | SubmissionPermanentFailureResult;

export interface ProcessSubmissionOptions {
  expectedWorkerId?: string;
  now?: Date;
  retryBaseDelayMs?: number;
  retryMaximumDelayMs?: number;
}

export interface RunSubmissionWorkerOptions
  extends
    Omit<SubmissionOutboxClaimInput, "workerId">,
    Omit<ProcessSubmissionOptions, "expectedWorkerId" | "now"> {
  workerId: string;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const retryableHttpStatuses = new Set([408, 425, 429]);
const retryableErrorCodes = new Set([
  "EAI_AGAIN",
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENETDOWN",
  "ENETUNREACH",
  "EPIPE",
  "ETIMEDOUT",
]);

function operationFor(kind: SubmissionOutboxRecord["payload"]["kind"]) {
  return kind === "STANDARD" ? ("clearance" as const) : ("reporting" as const);
}

function expectedOutboxOperation(operation: SubmissionOperation) {
  return operation === "clearance"
    ? ("CLEARANCE" as const)
    : ("REPORTING" as const);
}

function pendingStatus(operation: SubmissionOperation) {
  return operation === "clearance"
    ? ("CLEARANCE_PENDING" as const)
    : ("REPORTING_PENDING" as const);
}

function successStatus(operation: SubmissionOperation) {
  return operation === "clearance"
    ? ("CLEARED" as const)
    : ("REPORTED" as const);
}

function isOfficialSha256Hash(value: string) {
  const hash = value.trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(hash)) return false;
  const bytes = Buffer.from(hash, "base64");
  return bytes.length === 32 && bytes.toString("base64") === hash;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasXmlSignature(signedXml: string) {
  return (
    /http:\/\/www\.w3\.org\/2000\/09\/xmldsig#/i.test(signedXml) &&
    /<(?:[A-Za-z_][\w.-]*:)?Signature\b/i.test(signedXml) &&
    /<(?:[A-Za-z_][\w.-]*:)?SignatureValue\b[^>]*>\s*[^<\s]+/i.test(
      signedXml,
    ) &&
    /<(?:[A-Za-z_][\w.-]*:)?DigestValue\b[^>]*>\s*[^<\s]+/i.test(signedXml)
  );
}

function artifactErrors(
  work: SubmissionOutboxRecord,
  operation: SubmissionOperation,
  expectedWorkerId?: string,
) {
  const errors: Array<{
    code:
      | "ARTIFACT_NOT_SUBMITTABLE"
      | "OUTBOX_OPERATION_MISMATCH"
      | "OUTBOX_NOT_CLAIMED";
    message: string;
  }> = [];
  const artifact = work.payload;

  if (
    work.status !== "PROCESSING" ||
    (expectedWorkerId !== undefined && work.lockedBy !== expectedWorkerId)
  )
    errors.push({
      code: "OUTBOX_NOT_CLAIMED",
      message:
        "Submission work must be claimed by the active worker before sending.",
    });

  if (work.operation !== expectedOutboxOperation(operation))
    errors.push({
      code: "OUTBOX_OPERATION_MISMATCH",
      message:
        artifact.kind === "STANDARD"
          ? "A standard invoice can only be submitted for clearance."
          : "A simplified invoice can only be submitted for reporting.",
    });

  if (
    artifact.artifactStage !== "SIGNED" ||
    artifact.hashSource !== "OFFICIAL_SDK" ||
    artifact.signatureVerified !== true
  )
    errors.push({
      code: "ARTIFACT_NOT_SUBMITTABLE",
      message:
        "Only an officially hashed, signed, and signature-verified artifact can be submitted.",
    });

  const uuid = artifact.uuid.trim();
  const signedXml = artifact.signedXml.trim();
  if (
    !uuidPattern.test(uuid) ||
    !isOfficialSha256Hash(artifact.officialHash) ||
    !signedXml.startsWith("<") ||
    !hasXmlSignature(signedXml)
  )
    errors.push({
      code: "ARTIFACT_NOT_SUBMITTABLE",
      message:
        "The submission artifact requires a valid UUID, official SHA-256 invoice hash, and XML digital signature.",
    });

  if (
    uuidPattern.test(uuid) &&
    !new RegExp(
      `<(?:[A-Za-z_][\\w.-]*:)?UUID\\b[^>]*>\\s*${escapeRegExp(uuid)}\\s*<`,
      "i",
    ).test(signedXml)
  )
    errors.push({
      code: "ARTIFACT_NOT_SUBMITTABLE",
      message: "The signed XML UUID does not match the queued invoice UUID.",
    });

  return errors;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function arrayHasEntries(value: unknown) {
  return Array.isArray(value) && value.length > 0;
}

function hasOfficialValidationErrors(body: unknown) {
  const response = asRecord(body);
  if (!response) return false;
  const validation = asRecord(response.validationResults);
  return Boolean(
    arrayHasEntries(response.errors) ||
    arrayHasEntries(validation?.errorMessages) ||
    String(validation?.status ?? "").toUpperCase() === "ERROR",
  );
}

function officialDisposition(operation: SubmissionOperation, body: unknown) {
  const response = asRecord(body);
  if (!response) return undefined;
  const key = operation === "clearance" ? "clearanceStatus" : "reportingStatus";
  const value = response[key];
  return typeof value === "string" ? value.trim().toUpperCase() : undefined;
}

function bodyMessage(body: unknown) {
  const response = asRecord(body);
  if (!response) return undefined;
  const direct = [response.message, response.error, response.detail].find(
    (value) => typeof value === "string" && value.trim(),
  );
  if (typeof direct === "string") return direct.trim().slice(0, 1_000);

  const validation = asRecord(response.validationResults);
  const messages = validation?.errorMessages;
  if (!Array.isArray(messages)) return undefined;
  const first = messages[0];
  if (typeof first === "string") return first.trim().slice(0, 1_000);
  const item = asRecord(first);
  const value = item?.message ?? item?.code;
  return typeof value === "string" ? value.trim().slice(0, 1_000) : undefined;
}

function responseDetails(response: FatooraSubmissionResponse) {
  return response.ok ? response.body : response.error.details;
}

function errorMessage(error: unknown) {
  if (error instanceof Error && error.message.trim())
    return error.message.trim().slice(0, 1_000);
  return "FATOORA submission failed without a usable error message.";
}

function isRetryableTransportError(error: unknown) {
  const candidate = asRecord(error);
  if (candidate?.retryable === true) return true;
  if (candidate?.retryable === false) return false;
  if (error instanceof TypeError) return true;
  if (error instanceof Error) {
    if (["AbortError", "TimeoutError"].includes(error.name)) return true;
    const code = candidate?.code;
    return typeof code === "string" && retryableErrorCodes.has(code);
  }
  return false;
}

function safePositiveInteger(value: number | undefined, fallback: number) {
  return Number.isFinite(value) && Number(value) > 0
    ? Math.trunc(Number(value))
    : fallback;
}

function requestEvidence(
  work: SubmissionOutboxRecord,
  operation: SubmissionOperation,
  submitted: boolean,
): SubmissionRequestEvidence {
  return {
    schemaVersion: 1,
    submitted,
    operation,
    documentKind: work.payload.kind,
    invoiceId: work.invoiceId,
    uuid: work.payload.uuid.trim(),
    invoiceHash: work.payload.officialHash.trim(),
    idempotencyKey: work.idempotencyKey,
    artifactStage: "SIGNED",
    hashSource: "OFFICIAL_SDK",
    signatureVerified: true,
  };
}

function permanentFailure(
  work: SubmissionOutboxRecord,
  operation: SubmissionOperation,
  processedAt: string,
  code: SubmissionPermanentFailureResult["code"],
  error: string,
  submitted: boolean,
  response?: FatooraSubmissionResponse,
  invoiceStatus: "REJECTED" | null = null,
): SubmissionPermanentFailureResult {
  return {
    action: "MARK_PERMANENT_FAILURE",
    outboxId: work.id,
    invoiceId: work.invoiceId,
    operation,
    attempt: work.attempts,
    processedAt,
    request: requestEvidence(work, operation, submitted),
    invoiceStatus,
    code,
    error,
    response,
  };
}

function retryOrExhausted(
  work: SubmissionOutboxRecord,
  operation: SubmissionOperation,
  processedAt: string,
  code: SubmissionRetryResult["code"],
  error: string,
  options: ProcessSubmissionOptions,
  response?: FatooraSubmissionResponse,
): SubmissionRetryResult | SubmissionPermanentFailureResult {
  if (work.attempts >= work.maxAttempts)
    return permanentFailure(
      work,
      operation,
      processedAt,
      "MAX_ATTEMPTS_EXHAUSTED",
      `Submission retry limit exhausted. Last error: ${error}`,
      true,
      response,
    );

  return {
    action: "SCHEDULE_RETRY",
    outboxId: work.id,
    invoiceId: work.invoiceId,
    operation,
    attempt: work.attempts,
    processedAt,
    request: requestEvidence(work, operation, true),
    invoiceStatus: pendingStatus(operation),
    code,
    error,
    response,
    retry: {
      at: processedAt,
      baseDelayMs: safePositiveInteger(options.retryBaseDelayMs, 5_000),
      maxDelayMs: safePositiveInteger(options.retryMaximumDelayMs, 3_600_000),
    },
  };
}

/**
 * Submits one already-claimed item and returns the exact durable transition to
 * persist. No candidate/local XML can cross the submitter boundary.
 */
export async function processClaimedSubmission(
  work: SubmissionOutboxRecord,
  submitter: FatooraSubmitter,
  options: ProcessSubmissionOptions = {},
): Promise<SubmissionPersistenceResult> {
  const operation = operationFor(work.payload.kind);
  const processedAt = (options.now ?? new Date()).toISOString();
  const errors = artifactErrors(work, operation, options.expectedWorkerId);
  if (errors.length) {
    const operationError = errors.find(
      (item) => item.code === "OUTBOX_OPERATION_MISMATCH",
    );
    const claimError = errors.find(
      (item) => item.code === "OUTBOX_NOT_CLAIMED",
    );
    const failure = operationError ?? claimError ?? errors[0];
    return permanentFailure(
      work,
      operation,
      processedAt,
      failure.code,
      errors.map((item) => item.message).join(" "),
      false,
    );
  }

  let response: FatooraSubmissionResponse;
  try {
    response =
      operation === "clearance"
        ? await submitter.submit("clearance", {
            documentKind: "STANDARD",
            invoiceHash: work.payload.officialHash.trim(),
            uuid: work.payload.uuid.trim(),
            xml: work.payload.signedXml,
          })
        : await submitter.submit("reporting", {
            documentKind: "SIMPLIFIED",
            invoiceHash: work.payload.officialHash.trim(),
            uuid: work.payload.uuid.trim(),
            xml: work.payload.signedXml,
          });
  } catch (error) {
    const message = errorMessage(error);
    if (isRetryableTransportError(error))
      return retryOrExhausted(
        work,
        operation,
        processedAt,
        "TRANSPORT_ERROR",
        message,
        options,
      );
    return permanentFailure(
      work,
      operation,
      processedAt,
      "SUBMISSION_CONFIGURATION_ERROR",
      message,
      false,
    );
  }

  if (!response.ok) {
    const message = response.error.message;
    if (
      response.error.retryable ||
      (response.status !== null &&
        (retryableHttpStatuses.has(response.status) || response.status >= 500))
    )
      return retryOrExhausted(
        work,
        operation,
        processedAt,
        response.error.code === "HTTP_ERROR"
          ? "FATOORA_TEMPORARY_FAILURE"
          : "TRANSPORT_ERROR",
        message,
        options,
        response,
      );

    if (response.status === 401 || response.status === 403)
      return permanentFailure(
        work,
        operation,
        processedAt,
        "FATOORA_AUTHORIZATION_FAILURE",
        message,
        true,
        response,
      );

    if (
      response.error.code === "CONFIGURATION_ERROR" ||
      response.error.code === "SUBMISSION_DISABLED" ||
      response.error.code === "PRODUCTION_GATES_INCOMPLETE" ||
      response.error.code === "INVALID_REQUEST"
    )
      return permanentFailure(
        work,
        operation,
        processedAt,
        "SUBMISSION_CONFIGURATION_ERROR",
        message,
        false,
        response,
      );

    if (response.status === 400 || response.status === 422)
      return permanentFailure(
        work,
        operation,
        processedAt,
        "FATOORA_REJECTION",
        bodyMessage(response.error.details) ?? message,
        true,
        response,
        "REJECTED",
      );

    return permanentFailure(
      work,
      operation,
      processedAt,
      "AMBIGUOUS_FATOORA_RESPONSE",
      message,
      true,
      response,
    );
  }

  const disposition = officialDisposition(operation, response.body);
  const expectedDisposition = successStatus(operation);
  const validationErrors = hasOfficialValidationErrors(response.body);

  if (
    response.ok &&
    response.status >= 200 &&
    response.status < 300 &&
    disposition === expectedDisposition &&
    !validationErrors
  )
    return {
      action: "MARK_SUCCESS",
      outboxId: work.id,
      invoiceId: work.invoiceId,
      operation,
      attempt: work.attempts,
      processedAt,
      request: requestEvidence(work, operation, true),
      invoiceStatus: successStatus(operation),
      response,
    };

  if (
    retryableHttpStatuses.has(response.status) ||
    (response.status >= 500 && response.status <= 599)
  )
    return retryOrExhausted(
      work,
      operation,
      processedAt,
      "FATOORA_TEMPORARY_FAILURE",
      bodyMessage(responseDetails(response)) ??
        `FATOORA returned HTTP ${response.status}.`,
      options,
      response,
    );

  if (response.status === 401 || response.status === 403)
    return permanentFailure(
      work,
      operation,
      processedAt,
      "FATOORA_AUTHORIZATION_FAILURE",
      bodyMessage(responseDetails(response)) ??
        `FATOORA authorization failed with HTTP ${response.status}.`,
      true,
      response,
    );

  if (validationErrors || (disposition && disposition !== expectedDisposition))
    return permanentFailure(
      work,
      operation,
      processedAt,
      "FATOORA_REJECTION",
      bodyMessage(responseDetails(response)) ??
        `FATOORA did not ${operation === "clearance" ? "clear" : "report"} the invoice.`,
      true,
      response,
      "REJECTED",
    );

  return permanentFailure(
    work,
    operation,
    processedAt,
    "AMBIGUOUS_FATOORA_RESPONSE",
    `FATOORA returned HTTP ${response.status} without an explicit ${expectedDisposition} disposition. Manual reconciliation is required before retrying.`,
    true,
    response,
  );
}

function normalizedString(
  record: Record<string, unknown> | undefined,
  key: string,
) {
  const value = record?.[key];
  return typeof value === "string" ? value : null;
}

function isOfficialRejection(result: SubmissionPersistenceResult) {
  return (
    result.action === "MARK_PERMANENT_FAILURE" &&
    result.code === "FATOORA_REJECTION" &&
    result.invoiceStatus === "REJECTED"
  );
}

function evidenceOutcome(result: SubmissionPersistenceResult) {
  if (result.action === "MARK_SUCCESS") return "SUCCESS" as const;
  if (result.action === "SCHEDULE_RETRY") return "RETRY" as const;
  if (isOfficialRejection(result)) return "OFFICIAL_REJECTION" as const;
  if (
    result.code === "SUBMISSION_CONFIGURATION_ERROR" ||
    result.code === "FATOORA_AUTHORIZATION_FAILURE"
  )
    return "CONFIGURATION_FAILURE" as const;
  if (result.code === "AMBIGUOUS_FATOORA_RESPONSE") return "AMBIGUOUS" as const;
  return "LOCAL_FAILURE" as const;
}

/**
 * Produces stable, repository-safe evidence. In particular,
 * `officialRejection` is true only for an explicit FATOORA rejection; local
 * safety/configuration failures must never move an invoice to REJECTED.
 */
export function submissionEvidenceForResult(
  result: SubmissionPersistenceResult,
): SubmissionPersistenceEvidence {
  const response = result.response;
  const rawBody = response
    ? response.ok
      ? response.body
      : (response.error.details ?? null)
    : null;
  const body = asRecord(rawBody);
  const clientError = response && !response.ok ? response.error : undefined;
  const code = result.action === "MARK_SUCCESS" ? null : result.code;
  const error = result.action === "MARK_SUCCESS" ? null : result.error;
  const officialRejection = isOfficialRejection(result);
  const invoiceStatus =
    result.action === "MARK_PERMANENT_FAILURE" && !officialRejection
      ? null
      : result.invoiceStatus;

  return {
    request: result.request,
    response: {
      schemaVersion: 1,
      outcome: evidenceOutcome(result),
      officialRejection,
      invoiceStatus,
      code,
      error,
      processedAt: result.processedAt,
      received: Boolean(response && response.status !== null),
      httpStatus: response?.status ?? null,
      requestId: response?.requestId ?? null,
      environment: response?.environment ?? null,
      clearanceStatus: normalizedString(body, "clearanceStatus"),
      reportingStatus: normalizedString(body, "reportingStatus"),
      clearedInvoice: normalizedString(body, "clearedInvoice"),
      validationResults: body?.validationResults ?? null,
      clientError: clientError
        ? {
            code: clientError.code,
            message: clientError.message,
            retryable: clientError.retryable,
            details: clientError.details ?? null,
          }
        : null,
      rawBody,
    },
  };
}

/** Persist one typed processing result using the lock owner that claimed it. */
export async function persistSubmissionResult(
  repository: SubmissionOutboxRepository,
  workerId: string,
  result: SubmissionPersistenceResult,
) {
  const evidence = submissionEvidenceForResult(result);
  if (result.action === "MARK_SUCCESS")
    return repository.markSuccess(result.outboxId, workerId, evidence);
  if (result.action === "SCHEDULE_RETRY")
    return repository.scheduleRetry(result.outboxId, workerId, result.error, {
      ...evidence,
      ...result.retry,
    });
  return repository.markPermanentFailure(
    result.outboxId,
    workerId,
    result.error,
    evidence,
  );
}

/**
 * Small worker facade: claim, submit, and immediately release/persist each
 * claimed item. Processing is sequential to avoid bursts against FATOORA.
 */
export class SubmissionService {
  constructor(
    private readonly repository: SubmissionOutboxRepository,
    private readonly submitter: FatooraSubmitter,
  ) {}

  async runOnce(
    options: RunSubmissionWorkerOptions,
  ): Promise<SubmissionPersistenceResult[]> {
    const workerId = options.workerId.trim();
    if (!workerId) throw new Error("A submission worker id is required.");
    const claimAt = options.at ?? new Date().toISOString();
    const work = await this.repository.claimDueWork({
      workerId,
      limit: options.limit,
      lockTtlMs: options.lockTtlMs,
      at: claimAt,
    });
    const results: SubmissionPersistenceResult[] = [];
    for (const item of work) {
      const result = await processClaimedSubmission(item, this.submitter, {
        expectedWorkerId: workerId,
        now: new Date(claimAt),
        retryBaseDelayMs: options.retryBaseDelayMs,
        retryMaximumDelayMs: options.retryMaximumDelayMs,
      });
      await persistSubmissionResult(this.repository, workerId, result);
      results.push(result);
    }
    return results;
  }
}
