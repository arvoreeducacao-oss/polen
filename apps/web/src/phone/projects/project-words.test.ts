import { describe, expect, it } from "vitest";
import { firstLine } from "./project-words.ts";

describe("the first line of the instructions", () => {
  it("skips empty lines and the marks of a heading or a list", () => {
    expect(firstLine("\n\n## How we write\nShort sentences")).toBe("How we write");
    expect(firstLine("- Answer in English\n- Be brief")).toBe("Answer in English");
    expect(firstLine("1. Read the plan")).toBe("Read the plan");
    expect(firstLine("  Numbers come from the sheet")).toBe("Numbers come from the sheet");
  });

  it("is empty when nothing was written", () => {
    expect(firstLine("")).toBeNull();
    expect(firstLine(" \n ")).toBeNull();
  });
});
