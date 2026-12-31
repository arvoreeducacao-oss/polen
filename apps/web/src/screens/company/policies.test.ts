import { describe, expect, it } from "vitest";
import { retentionChoices, toggleAgent } from "./policies.ts";

describe("retentionChoices", () => {
  it("offers the standard periods and forever", () => {
    expect(retentionChoices(365)).toEqual([30, 90, 180, 365, 730, 1825, null]);
    expect(retentionChoices(null)).toEqual([30, 90, 180, 365, 730, 1825, null]);
  });

  it("keeps a period set elsewhere in its place", () => {
    expect(retentionChoices(45)).toEqual([30, 45, 90, 180, 365, 730, 1825, null]);
  });
});

describe("toggleAgent", () => {
  it("adds and removes an agent in a fixed order", () => {
    expect(toggleAgent(["codex"], "moss")).toEqual(["moss", "codex"]);
    expect(toggleAgent(["moss", "claude_code", "codex"], "claude_code")).toEqual(["moss", "codex"]);
  });

  it("never leaves nobody able to work", () => {
    expect(toggleAgent(["moss"], "moss")).toEqual(["moss"]);
  });
});
