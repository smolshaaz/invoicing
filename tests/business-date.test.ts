import { describe, expect, it } from "vitest";
import { addCalendarDays, riyadhDate } from "../lib/business-date";

describe("Saudi business dates", () => {
  it("uses the Riyadh calendar after local midnight but before UTC midnight", () => {
    expect(riyadhDate(new Date("2026-08-12T22:30:00.000Z"))).toBe("2026-08-13");
  });

  it("adds calendar days without relying on the host timezone", () => {
    expect(addCalendarDays("2026-12-25", 14)).toBe("2027-01-08");
  });
});
