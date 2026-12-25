import "server-only";

export type FatooraEnvironment =
  | "developer-portal"
  | "simulation"
  | "production";
export type FatooraOperation = "compliance" | "reporting" | "clearance";
export type FatooraDocumentKind = "STANDARD" | "SIMPLIFIED";

export type FatooraJsonValue =
  | string
  | number
  | boolean
  | null
  | FatooraJsonValue[]
  | { [key: string]: FatooraJsonValue };

const paths: Record<FatooraOperation, string> = {
  compliance: "/compliance/invoices",
  reporting: "/invoices/reporting/single",
  clearance: "/invoices/clearance/single",
};

const baseUrls: Record<FatooraEnvironment, string> = {
  "developer-portal":
    "https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal",
  production: "https://gw-fatoora.zatca.gov.sa/e-invoicing/core",
  simulation: "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation",
};

const productionGateKeys = [
  "FATOORA_AUTH_READY",
  "FATOORA_OFFICIAL_SDK_READY",
  "FATOORA_SIGNING_READY",
  "FATOORA_ARCHIVE_READY",
  "FATOORA_OUTBOX_READY",
] as const;

const defaultTimeoutMs = 30_000;
const maximumTimeoutMs = 300_000;
const maximumResponseBytes = 256 * 1024;

export interface FatooraCredentials {
  certificate: string;
  secret: string;
}

interface FatooraRequestBase {
  invoiceHash: string;
  uuid: string;
  xml: string;
}

export interface FatooraComplianceRequest extends FatooraRequestBase {
  documentKind: FatooraDocumentKind;
}

export interface FatooraReportingRequest extends FatooraRequestBase {
  documentKind: "SIMPLIFIED";
}

export interface FatooraClearanceRequest extends FatooraRequestBase {
  documentKind: "STANDARD";
}

export interface FatooraRequestByOperation {
  compliance: FatooraComplianceRequest;
  reporting: FatooraReportingRequest;
  clearance: FatooraClearanceRequest;
}

export interface FatooraSubmitOptions {
  /**
   * Cancels this one attempt. Retry scheduling belongs to the durable outbox,
   * not to this HTTP client.
   */
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface FatooraValidationMessage {
  type: string | null;
  code: string | null;
  category: string | null;
  message: string;
  status: string | null;
}

export interface FatooraValidationResults {
  status: string;
  infoMessages: FatooraValidationMessage[];
  warningMessages: FatooraValidationMessage[];
  errorMessages: FatooraValidationMessage[];
}

interface FatooraResponseBase {
  validationResults: FatooraValidationResults;
  qrSellertStatus: string | null;
  qrBuyertStatus: string | null;
}

export interface FatooraComplianceResponse extends FatooraResponseBase {
  reportingStatus: string | null;
  clearanceStatus: string | null;
}

export interface FatooraReportingResponse extends FatooraResponseBase {
  reportingStatus: string;
  clearanceStatus: string | null;
}

export interface FatooraClearanceResponse extends FatooraResponseBase {
  reportingStatus: string | null;
  clearanceStatus: string;
  clearedInvoice: string | null;
}

export interface FatooraResponseByOperation {
  compliance: FatooraComplianceResponse;
  reporting: FatooraReportingResponse;
  clearance: FatooraClearanceResponse;
}

export type FatooraClientErrorCode =
  | "CONFIGURATION_ERROR"
  | "SUBMISSION_DISABLED"
  | "PRODUCTION_GATES_INCOMPLETE"
  | "INVALID_REQUEST"
  | "REQUEST_ABORTED"
  | "REQUEST_TIMEOUT"
  | "NETWORK_ERROR"
  | "RESPONSE_TOO_LARGE"
  | "RESPONSE_READ_ERROR"
  | "INVALID_RESPONSE"
  | "HTTP_ERROR";

export interface FatooraClientError {
  code: FatooraClientErrorCode;
  message: string;
  retryable: boolean;
  details?: FatooraJsonValue | string;
}

export interface FatooraSubmitSuccess<O extends FatooraOperation> {
  ok: true;
  operation: O;
  environment: FatooraEnvironment;
  status: number;
  requestId: string | null;
  body: FatooraResponseByOperation[O];
}

export interface FatooraSubmitFailure<O extends FatooraOperation> {
  ok: false;
  operation: O;
  environment: FatooraEnvironment;
  status: number | null;
  requestId: string | null;
  error: FatooraClientError;
}

export type FatooraSubmitResult<O extends FatooraOperation> =
  FatooraSubmitSuccess<O> | FatooraSubmitFailure<O>;

export type FatooraClientLoadResult =
  | { ok: true; client: FatooraClient }
  | { ok: false; error: FatooraClientError };

type ParsedBody =
  | { kind: "empty"; value: null }
  | { kind: "json"; value: FatooraJsonValue }
  | { kind: "text"; value: string };

type ParseResult<T> = { ok: true; value: T } | { ok: false; message: string };

class ResponseTooLargeError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJsonValue(value: unknown, depth = 0): value is FatooraJsonValue {
  if (depth > 40) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value))
    return value.every((item) => isJsonValue(item, depth + 1));
  if (!isRecord(value)) return false;
  return Object.values(value).every((item) => isJsonValue(item, depth + 1));
}

function requiredString(
  record: Record<string, unknown>,
  key: string,
): ParseResult<string> {
  const value = record[key];
  return typeof value === "string" && value.trim()
    ? { ok: true, value }
    : { ok: false, message: `Response field ${key} must be a string.` };
}

function nullableString(
  record: Record<string, unknown>,
  key: string,
): ParseResult<string | null> {
  const value = record[key];
  if (value === undefined || value === null) return { ok: true, value: null };
  return typeof value === "string"
    ? { ok: true, value }
    : {
        ok: false,
        message: `Response field ${key} must be a string or null.`,
      };
}

function parseValidationMessage(
  value: unknown,
): ParseResult<FatooraValidationMessage> {
  if (!isRecord(value))
    return { ok: false, message: "A validation message was not an object." };

  const message = requiredString(value, "message");
  if (!message.ok) return message;

  const type = nullableString(value, "type");
  if (!type.ok) return type;
  const code = nullableString(value, "code");
  if (!code.ok) return code;
  const category = nullableString(value, "category");
  if (!category.ok) return category;
  const status = nullableString(value, "status");
  if (!status.ok) return status;

  return {
    ok: true,
    value: {
      type: type.value,
      code: code.value,
      category: category.value,
      message: message.value,
      status: status.value,
    },
  };
}

function parseValidationMessageList(
  value: unknown,
  key: string,
): ParseResult<FatooraValidationMessage[]> {
  if (!Array.isArray(value))
    return { ok: false, message: `Response field ${key} must be an array.` };

  const messages: FatooraValidationMessage[] = [];
  for (const item of value) {
    const parsed = parseValidationMessage(item);
    if (!parsed.ok) return parsed;
    messages.push(parsed.value);
  }
  return { ok: true, value: messages };
}

function parseValidationResults(
  value: unknown,
): ParseResult<FatooraValidationResults> {
  if (!isRecord(value))
    return {
      ok: false,
      message: "Response field validationResults must be an object.",
    };

  const status = requiredString(value, "status");
  if (!status.ok) return status;
  const infoMessages = parseValidationMessageList(
    value.infoMessages,
    "validationResults.infoMessages",
  );
  if (!infoMessages.ok) return infoMessages;
  const warningMessages = parseValidationMessageList(
    value.warningMessages,
    "validationResults.warningMessages",
  );
  if (!warningMessages.ok) return warningMessages;
  const errorMessages = parseValidationMessageList(
    value.errorMessages,
    "validationResults.errorMessages",
  );
  if (!errorMessages.ok) return errorMessages;

  return {
    ok: true,
    value: {
      status: status.value,
      infoMessages: infoMessages.value,
      warningMessages: warningMessages.value,
      errorMessages: errorMessages.value,
    },
  };
}

function parseSuccessResponse<O extends FatooraOperation>(
  operation: O,
  documentKind: FatooraDocumentKind,
  value: FatooraJsonValue,
): ParseResult<FatooraResponseByOperation[O]> {
  if (!isRecord(value))
    return { ok: false, message: "FATOORA returned a non-object response." };

  const validationResults = parseValidationResults(value.validationResults);
  if (!validationResults.ok) return validationResults;
  const reportingStatus = nullableString(value, "reportingStatus");
  if (!reportingStatus.ok) return reportingStatus;
  const clearanceStatus = nullableString(value, "clearanceStatus");
  if (!clearanceStatus.ok) return clearanceStatus;
  const qrSellertStatus = nullableString(value, "qrSellertStatus");
  if (!qrSellertStatus.ok) return qrSellertStatus;
  const qrBuyertStatus = nullableString(value, "qrBuyertStatus");
  if (!qrBuyertStatus.ok) return qrBuyertStatus;

  const common = {
    validationResults: validationResults.value,
    qrSellertStatus: qrSellertStatus.value,
    qrBuyertStatus: qrBuyertStatus.value,
  };

  if (operation === "reporting") {
    if (documentKind !== "SIMPLIFIED")
      return {
        ok: false,
        message: "Reporting responses require a simplified document request.",
      };
    if (!reportingStatus.value)
      return {
        ok: false,
        message: "FATOORA reporting response omitted reportingStatus.",
      };
    return {
      ok: true,
      value: {
        ...common,
        reportingStatus: reportingStatus.value,
        clearanceStatus: clearanceStatus.value,
      } as FatooraResponseByOperation[O],
    };
  }

  if (operation === "clearance") {
    if (documentKind !== "STANDARD")
      return {
        ok: false,
        message: "Clearance responses require a standard document request.",
      };
    if (!clearanceStatus.value)
      return {
        ok: false,
        message: "FATOORA clearance response omitted clearanceStatus.",
      };
    const clearedInvoice = nullableString(value, "clearedInvoice");
    if (!clearedInvoice.ok) return clearedInvoice;
    return {
      ok: true,
      value: {
        ...common,
        reportingStatus: reportingStatus.value,
        clearanceStatus: clearanceStatus.value,
        clearedInvoice: clearedInvoice.value,
      } as FatooraResponseByOperation[O],
    };
  }

  const relevantStatus =
    documentKind === "STANDARD" ? clearanceStatus.value : reportingStatus.value;
  if (!relevantStatus)
    return {
      ok: false,
      message: `FATOORA compliance response omitted the ${
        documentKind === "STANDARD" ? "clearance" : "reporting"
      } status.`,
    };
  return {
    ok: true,
    value: {
      ...common,
      reportingStatus: reportingStatus.value,
      clearanceStatus: clearanceStatus.value,
    } as FatooraResponseByOperation[O],
  };
}

function canonicalBase64Sha256(value: string) {
  return (
    /^[A-Za-z0-9+/]{43}=$/.test(value) &&
    Buffer.from(value, "base64").length === 32
  );
}

function validUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function validateRequest<O extends FatooraOperation>(
  operation: O,
  request: FatooraRequestByOperation[O],
): string | null {
  if (!isRecord(request)) return "The FATOORA request must be an object.";
  if (!canonicalBase64Sha256(request.invoiceHash))
    return "invoiceHash must be a canonical Base64-encoded 32-byte hash.";
  if (!validUuid(request.uuid))
    return "uuid must use the standard UUID format.";
  if (typeof request.xml !== "string" || !request.xml.trim().startsWith("<"))
    return "xml must contain a non-empty XML document.";
  if (
    request.documentKind !== "STANDARD" &&
    request.documentKind !== "SIMPLIFIED"
  )
    return "documentKind must be STANDARD or SIMPLIFIED.";
  if (operation === "reporting" && request.documentKind !== "SIMPLIFIED")
    return "Only simplified documents may use the reporting operation.";
  if (operation === "clearance" && request.documentKind !== "STANDARD")
    return "Only standard documents may use the clearance operation.";
  return null;
}

function timeoutValue(value: number | undefined): ParseResult<number> {
  const timeoutMs = value ?? defaultTimeoutMs;
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > maximumTimeoutMs
  )
    return {
      ok: false,
      message: `timeoutMs must be an integer from 1 to ${maximumTimeoutMs}.`,
    };
  return { ok: true, value: timeoutMs };
}

function requestSignal(external: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort(
      new DOMException("FATOORA request timed out.", "TimeoutError"),
    );
  }, timeoutMs);
  timeout.unref?.();

  const abortFromCaller = () => controller.abort(external?.reason);
  if (external?.aborted) abortFromCaller();
  else external?.addEventListener("abort", abortFromCaller, { once: true });

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timeout);
      external?.removeEventListener("abort", abortFromCaller);
    },
  };
}

async function readLimitedText(response: Response) {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumResponseBytes)
    throw new ResponseTooLargeError();
  if (!response.body) return "";

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maximumResponseBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ResponseTooLargeError();
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function parseBody(text: string): ParsedBody {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "empty", value: null };
  try {
    const value: unknown = JSON.parse(trimmed);
    if (isJsonValue(value)) return { kind: "json", value };
  } catch {
    // Non-JSON error bodies are preserved as bounded, redacted text below.
  }
  return { kind: "text", value: trimmed };
}

const sensitiveKey =
  /authorization|certificate|credential|secret|password|token|private.?key|\botp\b|invoice|\bxml\b/i;

function redactText(value: string, exactSecrets: readonly string[]) {
  let redacted = value
    .replace(/Basic\s+[A-Za-z0-9+/=_-]+/gi, "Basic [REDACTED]")
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
      "[REDACTED PRIVATE KEY]",
    );
  for (const secret of exactSecrets) {
    if (secret.length >= 4)
      redacted = redacted.replaceAll(secret, "[REDACTED]");
  }
  return redacted;
}

function redactJson(
  value: FatooraJsonValue,
  exactSecrets: readonly string[],
): FatooraJsonValue {
  if (typeof value === "string") return redactText(value, exactSecrets);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value))
    return value.map((item) => redactJson(item, exactSecrets));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      sensitiveKey.test(key) ? "[REDACTED]" : redactJson(item, exactSecrets),
    ]),
  );
}

function safeDetails(
  body: ParsedBody,
  exactSecrets: readonly string[],
): FatooraJsonValue | string | undefined {
  if (body.kind === "empty") return undefined;
  return body.kind === "json"
    ? redactJson(body.value, exactSecrets)
    : redactText(body.value, exactSecrets);
}

function requestId(response: Response, exactSecrets: readonly string[]) {
  const value =
    response.headers.get("x-request-id") ??
    response.headers.get("request-id") ??
    response.headers.get("x-correlation-id");
  return value ? redactText(value.slice(0, 200), exactSecrets) : null;
}

function configurationError(message: string): FatooraClientError {
  return {
    code: "CONFIGURATION_ERROR",
    message,
    retryable: false,
  };
}

/**
 * Loads credentials from non-public, server-side environment variables and
 * returns only an opaque client. Credential values are never part of the
 * result, an error, or a public getter.
 */
export function loadFatooraClientFromEnvironment(
  environment: FatooraEnvironment,
): FatooraClientLoadResult {
  const prefix =
    environment === "production"
      ? "FATOORA_PRODUCTION"
      : environment === "developer-portal"
        ? "FATOORA_DEVELOPER_PORTAL"
        : "FATOORA_SIMULATION";
  const certificateKey = `${prefix}_CERTIFICATE`;
  const secretKey = `${prefix}_SECRET`;
  const certificate = process.env[certificateKey]?.trim();
  const secret = process.env[secretKey]?.trim();
  const rawTimeout = process.env.FATOORA_HTTP_TIMEOUT_MS?.trim();
  const configuredTimeout = rawTimeout ? Number(rawTimeout) : undefined;
  const parsedTimeout = timeoutValue(configuredTimeout);

  if (!certificate || !secret)
    return {
      ok: false,
      error: configurationError(
        `${certificateKey} and ${secretKey} must be configured on the server.`,
      ),
    };
  if (!parsedTimeout.ok)
    return {
      ok: false,
      error: configurationError(
        `FATOORA_HTTP_TIMEOUT_MS is invalid: ${parsedTimeout.message}`,
      ),
    };

  return {
    ok: true,
    client: new FatooraClient(
      environment,
      { certificate, secret },
      parsedTimeout.value,
    ),
  };
}

export class FatooraClient {
  readonly #environment: FatooraEnvironment;
  readonly #credentials: Readonly<FatooraCredentials>;
  readonly #timeoutMs: number;

  constructor(
    environment: FatooraEnvironment,
    credentials: FatooraCredentials,
    timeoutMs = defaultTimeoutMs,
  ) {
    const parsedTimeout = timeoutValue(timeoutMs);
    if (!parsedTimeout.ok) throw new TypeError(parsedTimeout.message);
    this.#environment = environment;
    this.#credentials = Object.freeze({
      certificate: credentials.certificate,
      secret: credentials.secret,
    });
    this.#timeoutMs = parsedTimeout.value;
  }

  async submit<O extends FatooraOperation>(
    operation: O,
    request: FatooraRequestByOperation[O],
    options: FatooraSubmitOptions = {},
  ): Promise<FatooraSubmitResult<O>> {
    const failure = (
      error: FatooraClientError,
      status: number | null = null,
      responseRequestId: string | null = null,
    ): FatooraSubmitFailure<O> => ({
      ok: false,
      operation,
      environment: this.#environment,
      status,
      requestId: responseRequestId,
      error,
    });

    const enabledKey =
      this.#environment === "production"
        ? "FATOORA_PRODUCTION_ENABLED"
        : this.#environment === "developer-portal"
          ? "FATOORA_DEVELOPER_PORTAL_ENABLED"
          : "FATOORA_SIMULATION_ENABLED";
    if (
      this.#environment !== "developer-portal" &&
      process.env[enabledKey] !== "true"
    )
      return failure({
        code: "SUBMISSION_DISABLED",
        message: `${
          this.#environment === "production" ? "Production" : "Simulation"
        } FATOORA submission is disabled.`,
        retryable: false,
      });

    if (this.#environment === "production") {
      const missingGates = productionGateKeys.filter(
        (key) => process.env[key] !== "true",
      );
      if (missingGates.length)
        return failure({
          code: "PRODUCTION_GATES_INCOMPLETE",
          message: "Production safety gates are incomplete.",
          retryable: false,
          details: { missingGates },
        });
    }

    if (
      !this.#credentials.certificate.trim() ||
      !this.#credentials.secret.trim()
    )
      return failure(
        configurationError("FATOORA credentials are not configured."),
      );

    const requestProblem = validateRequest(operation, request);
    if (requestProblem)
      return failure({
        code: "INVALID_REQUEST",
        message: requestProblem,
        retryable: false,
      });

    const timeout = timeoutValue(options.timeoutMs ?? this.#timeoutMs);
    if (!timeout.ok)
      return failure({
        code: "INVALID_REQUEST",
        message: timeout.message,
        retryable: false,
      });

    const authorization = Buffer.from(
      `${this.#credentials.certificate}:${this.#credentials.secret}`,
    ).toString("base64");
    const encodedInvoice = Buffer.from(request.xml, "utf8").toString("base64");
    const exactSecrets = [
      this.#credentials.certificate,
      this.#credentials.secret,
      authorization,
      request.xml,
      encodedInvoice,
    ];
    const controlledSignal = requestSignal(options.signal, timeout.value);
    let response: Response | undefined;
    let rawBody: string;

    try {
      response = await fetch(
        `${baseUrls[this.#environment]}${paths[operation]}`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${authorization}`,
            "Content-Type": "application/json",
            Accept: "application/json",
            "Accept-Version": "V2",
            "Clearance-Status": operation === "clearance" ? "1" : "0",
          },
          body: JSON.stringify({
            invoiceHash: request.invoiceHash,
            uuid: request.uuid,
            invoice: encodedInvoice,
          }),
          cache: "no-store",
          redirect: "error",
          signal: controlledSignal.signal,
        },
      );
      rawBody = await readLimitedText(response);
    } catch (error) {
      if (controlledSignal.timedOut())
        return failure({
          code: "REQUEST_TIMEOUT",
          message: `FATOORA did not respond within ${timeout.value} ms.`,
          retryable: true,
        });
      if (options.signal?.aborted)
        return failure({
          code: "REQUEST_ABORTED",
          message: "The FATOORA request was cancelled by the caller.",
          retryable: false,
        });
      if (error instanceof ResponseTooLargeError)
        return failure({
          code: "RESPONSE_TOO_LARGE",
          message:
            "FATOORA returned a response larger than the permitted limit.",
          retryable: false,
        });
      if (response)
        return failure(
          {
            code: "RESPONSE_READ_ERROR",
            message: "The FATOORA response could not be read.",
            retryable: true,
          },
          response.status,
          requestId(response, exactSecrets),
        );
      return failure({
        code: "NETWORK_ERROR",
        message: "FATOORA could not be reached.",
        retryable: true,
      });
    } finally {
      controlledSignal.cleanup();
    }

    const responseRequestId = requestId(response, exactSecrets);
    const body = parseBody(rawBody);
    if (!response.ok)
      return failure(
        {
          code: "HTTP_ERROR",
          message: `FATOORA returned HTTP ${response.status}.`,
          retryable: response.status === 429 || response.status >= 500,
          details: safeDetails(body, exactSecrets),
        },
        response.status,
        responseRequestId,
      );

    if (body.kind !== "json")
      return failure(
        {
          code: "INVALID_RESPONSE",
          message: "FATOORA returned a successful response without valid JSON.",
          retryable: false,
        },
        response.status,
        responseRequestId,
      );

    const parsed = parseSuccessResponse(
      operation,
      request.documentKind,
      body.value,
    );
    if (!parsed.ok)
      return failure(
        {
          code: "INVALID_RESPONSE",
          message: parsed.message,
          retryable: false,
        },
        response.status,
        responseRequestId,
      );

    return {
      ok: true,
      operation,
      environment: this.#environment,
      status: response.status,
      requestId: responseRequestId,
      body: parsed.value,
    };
  }
}
