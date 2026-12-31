import { describe, expect, it } from "vitest";
import { contextPercent } from "./project-context.ts";

describe("contextPercent", () => {
  it("rounds to whole percent and never shows 0% for files that use some context", () => {
    expect(contextPercent(0, 200_000)).toBe(0);
    expect(contextPercent(100, 200_000)).toBe(1);
    expect(contextPercent(8_000, 200_000)).toBe(4);
    expect(contextPercent(50, 0)).toBe(0);
  });
});
