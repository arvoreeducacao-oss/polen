import { describe, expect, it } from "vitest";
import { isTap } from "../quiet-focus.ts";
import { closesAtOnce } from "./composer-open.ts";

describe("the message box when the keyboard goes away", () => {
  it("closes at once when the person did not touch it", () => {
    expect(closesAtOnce({ pressedAt: null, now: 5_000 })).toBe(true);
    expect(closesAtOnce({ pressedAt: 1_000, now: 5_000 })).toBe(true);
  });

  it("waits when a button inside it was just touched, so the touch still lands", () => {
    expect(closesAtOnce({ pressedAt: 4_800, now: 5_000 })).toBe(false);
  });
});

describe("a tap that opens the keyboard", () => {
  it("is short and stays in place, so a long press and a scroll keep what they do", () => {
    expect(isTap({ dx: 2, dy: 3, ms: 90 })).toBe(true);
    expect(isTap({ dx: 0, dy: 0, ms: 700 })).toBe(false);
    expect(isTap({ dx: 0, dy: 24, ms: 120 })).toBe(false);
  });
});
