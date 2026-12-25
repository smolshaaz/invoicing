import { describe, expect, it } from "vitest";
import {
  passwordMatches,
  safeReturnPath,
  sessionMatches,
  siteSessionToken,
} from "../lib/site-auth";

describe("site password protection", () => {
  it("accepts only the configured password", () => {
    expect(passwordMatches("test-password", "test-password")).toBe(true);
    expect(passwordMatches("wrong", "test-password")).toBe(false);
  });

  it("signs sessions and invalidates them when the password changes", () => {
    const token = siteSessionToken("test-password", "test-secret");
    expect(sessionMatches(token, "test-password", "test-secret")).toBe(true);
    expect(sessionMatches(token, "new-password", "test-secret")).toBe(false);
  });

  it("allows only local return paths", () => {
    expect(safeReturnPath("/invoices?status=draft")).toBe(
      "/invoices?status=draft",
    );
    expect(safeReturnPath("https://example.com")).toBe("/dashboard");
    expect(safeReturnPath("//example.com")).toBe("/dashboard");
  });
});
