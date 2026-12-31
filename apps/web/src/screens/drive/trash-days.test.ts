import { describe, expect, it } from "vitest";
import { trashDaysLeft } from "./trash-days.ts";

const now = Date.parse("2026-12-20T12:00:00.000Z");

describe("days left in the trash", () => {
  it("counts whole days until the item is deleted for good", () => {
    expect(trashDaysLeft("2026-12-20T11:00:00.000Z", 30, now)).toBe(30);
    expect(trashDaysLeft("2026-11-20T13:00:00.000Z", 30, now)).toBe(1);
  });

  it("says zero once the deadline passed and the cleanup has not run yet", () => {
    expect(trashDaysLeft("2026-11-20T11:00:00.000Z", 30, now)).toBe(0);
    expect(trashDaysLeft("2026-12-01T12:00:00.000Z", 7, now)).toBe(0);
  });
});
