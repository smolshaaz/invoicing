import "server-only";

import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { SubmissionService } from "@/lib/compliance/submission-service";
import {
  loadFatooraClientFromEnvironment,
  type FatooraEnvironment,
} from "@/lib/compliance/fatoora";
import { repository } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const batchLimit = 5;
const lockTtlMs = 30 * 60 * 1000;
const productionGateKeys = [
  "FATOORA_AUTH_READY",
  "FATOORA_OFFICIAL_SDK_READY",
  "FATOORA_SIGNING_READY",
  "FATOORA_ARCHIVE_READY",
  "FATOORA_OUTBOX_READY",
] as const;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function bearerToken(header: string | null) {
  const match = /^Bearer ([^\s]+)$/.exec(header ?? "");
  return match?.[1] ?? "";
}

function tokenDigest(value: string) {
  return createHash("sha256").update(value, "utf8").digest();
}

function tokensMatch(candidate: string, expected: string) {
  return timingSafeEqual(tokenDigest(candidate), tokenDigest(expected));
}

function configuredEnvironment(): FatooraEnvironment | null {
  const value = process.env.FATOORA_ENVIRONMENT;
  // This worker mutates the legal invoice lifecycle. Qualification traffic
  // belongs in a separate simulation workflow and must never mark a document
  // as cleared or reported.
  return value === "production" ? value : null;
}

function submissionGatesReady(environment: FatooraEnvironment) {
  const enabledKey =
    environment === "production"
      ? "FATOORA_PRODUCTION_ENABLED"
      : "FATOORA_SIMULATION_ENABLED";
  if (process.env[enabledKey] !== "true") return false;
  return (
    environment !== "production" ||
    productionGateKeys.every((key) => process.env[key] === "true")
  );
}

export async function POST(request: Request) {
  const workerSecret = process.env.FATOORA_WORKER_SECRET?.trim();
  if (!workerSecret)
    return json({ ok: false, code: "WORKER_NOT_CONFIGURED" }, 503);

  const candidate = bearerToken(request.headers.get("authorization"));
  if (!candidate || !tokensMatch(candidate, workerSecret))
    return Response.json(
      { ok: false, code: "UNAUTHORIZED" },
      {
        status: 401,
        headers: {
          "Cache-Control": "no-store",
          "WWW-Authenticate": "Bearer",
        },
      },
    );

  const environment = configuredEnvironment();
  if (!environment || !submissionGatesReady(environment))
    return json({ ok: false, code: "FATOORA_NOT_CONFIGURED" }, 503);

  const loadedClient = loadFatooraClientFromEnvironment(environment);
  if (!loadedClient.ok)
    return json({ ok: false, code: "FATOORA_NOT_CONFIGURED" }, 503);

  try {
    const service = new SubmissionService(
      repository.outbox,
      loadedClient.client,
    );
    const results = await service.runOnce({
      workerId: `internal-fatoora-${randomUUID()}`,
      limit: batchLimit,
      lockTtlMs,
    });
    const counts = {
      succeeded: 0,
      retryScheduled: 0,
      permanentlyFailed: 0,
    };
    const codes: Record<string, number> = {};

    for (const result of results) {
      const code =
        result.action === "MARK_SUCCESS" ? result.invoiceStatus : result.code;
      codes[code] = (codes[code] ?? 0) + 1;
      if (result.action === "MARK_SUCCESS") counts.succeeded += 1;
      else if (result.action === "SCHEDULE_RETRY") counts.retryScheduled += 1;
      else counts.permanentlyFailed += 1;
    }

    return json(
      {
        ok: true,
        processed: results.length,
        counts,
        codes,
      },
      200,
    );
  } catch {
    return json({ ok: false, code: "WORKER_RUN_FAILED" }, 503);
  }
}
