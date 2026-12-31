import { describe, expect, it } from "vitest";
import { withSkill } from "./add-text.ts";

describe("withSkill", () => {
  it("starts the message with the skill when nothing is written", () => {
    expect(withSkill("", "freight-table")).toBe("/freight-table ");
    expect(withSkill("  \n", "freight-table")).toBe("/freight-table ");
  });

  it("goes after what the person already wrote", () => {
    expect(withSkill("Compare these three ", "freight-table")).toBe("Compare these three /freight-table ");
  });
});
