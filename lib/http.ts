import { NextResponse } from "next/server";
import type { ZodError } from "zod";
import { DomainError } from "./domain-error";

const domainMessages = [
  "not found",
  "Only ",
  "Cannot ",
  "cannot be",
  "requires ",
  "must keep",
  "Configure and save",
  "locked after",
  "changed concurrently",
  "link is invalid",
  "Payment must",
  "Credit notes are",
  "A correction reason",
];

export function apiError(error: unknown, status = 400) {
  if (error instanceof DomainError)
    return NextResponse.json(
      { error: error.message, code: error.code },
      {
        status: error.status,
        headers: error.status === 503 ? { "Retry-After": "1" } : undefined,
      },
    );
  if (error && typeof error === "object" && "issues" in error) {
    const zod = error as ZodError;
    return NextResponse.json(
      {
        error: "Validation failed",
        issues: zod.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 422 },
    );
  }
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    String((error as { code: unknown }).code).startsWith("SQLITE_")
  ) {
    const code = String((error as { code: unknown }).code);
    const conflict = code.includes("CONSTRAINT");
    const busy = code.includes("BUSY") || code.includes("LOCKED");
    return NextResponse.json(
      {
        error: busy
          ? "The workspace is busy. Retry the request."
          : conflict
            ? "That value already exists or is linked to another record."
            : "The workspace database could not complete the request.",
      },
      {
        status: busy ? 503 : conflict ? 409 : 500,
        headers: busy ? { "Retry-After": "1" } : undefined,
      },
    );
  }
  if (error instanceof Error) {
    const isMissing = error.message.toLowerCase().includes("not found");
    const isKnown = domainMessages.some((fragment) =>
      error.message.includes(fragment),
    );
    if (isMissing || isKnown)
      return NextResponse.json(
        { error: error.message },
        { status: isMissing ? 404 : 409 },
      );
    console.error("Unhandled API error", error);
    return NextResponse.json(
      { error: "The server could not complete the request." },
      { status: 500 },
    );
  }
  return NextResponse.json({ error: "Request failed" }, { status });
}
