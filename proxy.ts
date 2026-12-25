import { NextResponse, type NextRequest } from "next/server";
import {
  sessionMatches,
  SITE_SESSION_COOKIE,
  siteAuthConfig,
} from "@/lib/site-auth";

const PUBLIC_PATHS = new Set(["/login", "/api/site-auth/login"]);

export function proxy(request: NextRequest) {
  const config = siteAuthConfig();

  // When SITE_PASSWORD is not configured, allow open public testing sandbox access.
  if (!config) return NextResponse.next();

  if (PUBLIC_PATHS.has(request.nextUrl.pathname)) return NextResponse.next();

  const session = request.cookies.get(SITE_SESSION_COOKIE)?.value;
  if (sessionMatches(session, config.password, config.sessionSecret))
    return NextResponse.next();

  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set(
    "next",
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
