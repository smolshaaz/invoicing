import { NextResponse, type NextRequest } from "next/server";
import {
  passwordMatches,
  safeReturnPath,
  SITE_SESSION_COOKIE,
  siteAuthConfig,
  siteSessionToken,
} from "@/lib/site-auth";

export async function POST(request: NextRequest) {
  const config = siteAuthConfig();
  if (!config) {
    return new NextResponse("Site access is not configured.", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const formData = await request.formData();
  const password = formData.get("password");
  const returnPath = safeReturnPath(formData.get("next"));

  if (
    typeof password !== "string" ||
    !passwordMatches(password, config.password)
  ) {
    const retryUrl = new URL("/login", request.url);
    retryUrl.searchParams.set("error", "1");
    retryUrl.searchParams.set("next", returnPath);
    return NextResponse.redirect(retryUrl, 303);
  }

  const response = NextResponse.redirect(new URL(returnPath, request.url), 303);
  response.cookies.set({
    name: SITE_SESSION_COOKIE,
    value: siteSessionToken(config.password, config.sessionSecret),
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 30,
    path: "/",
  });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
