import { describe, expect, it } from "vitest";
import { shortPassage } from "./ask-item.ts";

describe("a passage taken to the chat", () => {
  it("goes on one line", () => {
    expect(shortPassage("  Doors open\n at 9:00 ")).toBe("Doors open at 9:00");
  });

  it("is cut when it is too long", () => {
    const cut = shortPassage("fair ".repeat(400));
    expect(cut.length).toBeLessThanOrEqual(601);
    expect(cut.endsWith("…")).toBe(true);
  });
});
