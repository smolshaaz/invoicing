import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SITE_SESSION_COOKIE = "invoicing_session";

function safelyEqual(left: string, right: string) {
  const leftDigest = createHash("sha256").update(left).digest();
  const rightDigest = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

export function siteAuthConfig() {
  const password = process.env.SITE_PASSWORD;
  const sessionSecret = process.env.SITE_SESSION_SECRET;

  if (!password || !sessionSecret) return undefined;
  return { password, sessionSecret };
}

export function passwordMatches(candidate: string, expected: string) {
  return safelyEqual(candidate, expected);
}

export function siteSessionToken(password: string, sessionSecret: string) {
  return createHmac("sha256", sessionSecret)
    .update(`invoicing:v1:${password}`)
    .digest("base64url");
}

export function sessionMatches(
  candidate: string | undefined,
  password: string,
  sessionSecret: string,
) {
  return candidate
    ? safelyEqual(candidate, siteSessionToken(password, sessionSecret))
    : false;
}

export function safeReturnPath(candidate: FormDataEntryValue | null) {
  if (typeof candidate !== "string") return "/dashboard";
  if (!candidate.startsWith("/") || candidate.startsWith("//"))
    return "/dashboard";
  return candidate;
}
