import { describe, expect, it } from "vitest";
import { barHeights, monthKey, recentMonths, sharePercent } from "./usage.ts";

describe("usage helpers", () => {
  it("names months as year and month", () => {
    expect(monthKey(new Date(2026, 10, 25))).toBe("2026-11");
    expect(recentMonths(new Date(2026, 0, 10), 3)).toEqual(["2026-01", "2025-12", "2025-11"]);
  });

  it("scales the bars to the busiest day and keeps quiet days visible", () => {
    expect(
      barHeights([
        { day: "2026-11-01", spentMicros: 100 },
        { day: "2026-11-02", spentMicros: 50 },
        { day: "2026-11-03", spentMicros: 0 },
      ]),
    ).toEqual([100, 50, 2]);
    expect(barHeights([{ day: "2026-11-01", spentMicros: 0 }])).toEqual([0]);
  });

  it("caps the share of a limit at 100 and skips missing limits", () => {
    expect(sharePercent(45, 60)).toBe(75);
    expect(sharePercent(90, 60)).toBe(100);
    expect(sharePercent(10, null)).toBeNull();
    expect(sharePercent(10, 0)).toBeNull();
  });
});
