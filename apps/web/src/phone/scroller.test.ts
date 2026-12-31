import { describe, expect, it } from "vitest";
import { keepNumber, keptNumber } from "./scroller.ts";

describe("where a list was left", () => {
  it("comes back to it, and starts at the fallback", () => {
    expect(keptNumber("a-list", 40)).toBe(40);
    keepNumber("a-list", 320);
    expect(keptNumber("a-list", 40)).toBe(320);
    expect(keptNumber("another-list", 0)).toBe(0);
  });
});
