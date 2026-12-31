import { describe, expect, it } from "vitest";
import { answerLine, plainLine } from "./answer-line.ts";

describe("plainLine", () => {
  it("reads the first sentence without its marks", () => {
    expect(plainLine("## The **difference** is in the [freight](https://northwind.example)\n\nMore below.")).toBe(
      "The difference is in the freight",
    );
    expect(plainLine("1. *Three* deliveries and `one` pending item")).toBe("Three deliveries and one pending item");
  });

  it("keeps names with underscores", () => {
    expect(plainLine("Renamed total_cost to total_price")).toBe("Renamed total_cost to total_price");
  });

  it("skips code, tables and rules", () => {
    expect(plainLine("```\nselect 1\n```\n---\n| a | b |\nThe query is ready.")).toBe("The query is ready.");
    expect(plainLine("```\nselect 1\n```")).toBeNull();
  });

  it("cuts a long line", () => {
    const line = plainLine("word ".repeat(80)) ?? "";
    expect(line.length).toBeLessThanOrEqual(160);
    expect(line.endsWith("…")).toBe(true);
  });
});

describe("answerLine", () => {
  it("uses the last text of the answer", () => {
    const parts = [
      { type: "text", text: "Let me look." },
      { type: "tool", id: "t1", name: "search", input: {} },
      { type: "text", text: "It fits in 11 minutes." },
      { type: "text", text: "  " },
    ];
    expect(answerLine(JSON.stringify(parts))).toBe("It fits in 11 minutes.");
  });

  it("has nothing to say about an answer without text", () => {
    expect(answerLine("[]")).toBeNull();
    expect(answerLine("not json")).toBeNull();
  });
});
