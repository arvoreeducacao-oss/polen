import { describe, expect, it } from "vitest";
import type { ProviderRound, ProviderTurn } from "../providers/types.ts";
import {
  compactionThreshold,
  contextBudgetTokens,
  cutToolOutput,
  fitsUncut,
  fittedForSummary,
  pdfPageTokens,
  summaryAttachmentChars,
  summaryToolOutputChars,
  turnsTokens,
} from "./context-size.ts";

function toolRound(output: string): ProviderRound {
  return {
    text: "",
    toolCalls: [{ id: "call_1", name: "read", input: {} }],
    toolResults: [{ toolCallId: "call_1", output, isError: false }],
    native: null,
  };
}

const ask = (seq: number, text: string): ProviderTurn => ({ role: "user", blocks: [{ type: "text", text }], seq });
const answer = (seq: number, output: string): ProviderTurn => ({
  role: "assistant",
  rounds: [toolRound(output)],
  seq,
  connectionId: null,
});

describe("compactionThreshold", () => {
  it("caps a large window at the fixed budget", () => {
    expect(compactionThreshold(1_000_000)).toBe(contextBudgetTokens);
  });

  it("keeps 80% of a window smaller than the budget", () => {
    expect(compactionThreshold(100_000)).toBe(80_000);
  });

  it("uses the budget when the window is unknown", () => {
    expect(compactionThreshold(null)).toBe(contextBudgetTokens);
  });
});

describe("turnsTokens", () => {
  const pdf = (text: string, pages: number | null): ProviderTurn => ({
    role: "user",
    blocks: [{ type: "document", name: "report.pdf", mime: "application/pdf", base64: "", text, pages }],
    seq: 0,
  });

  it("counts a PDF by its pages, since the model may read each page as an image too", () => {
    expect(turnsTokens([pdf("short text", 100)])).toBe(100 * pdfPageTokens);
  });

  it("counts a PDF by its text when the text is longer than the pages", () => {
    expect(turnsTokens([pdf("t".repeat(40_000), 1)])).toBe(10_000);
  });

  it("counts a PDF by its text when the page count is unknown", () => {
    expect(turnsTokens([pdf("t".repeat(400), null)])).toBe(100);
  });
});

describe("cutToolOutput", () => {
  it("leaves a short output as it is", () => {
    expect(cutToolOutput("short", 10)).toBe("short");
  });

  it("keeps the start of a long output and tells the model how to get the rest", () => {
    const cut = cutToolOutput("a".repeat(50), 10);
    expect(cut.startsWith("a".repeat(10))).toBe(true);
    expect(cut).toContain("showing 10 of 50 characters");
    expect(cut).toContain("ask the tool for a smaller part");
  });
});

describe("fittedForSummary", () => {
  it("sends the conversation as it was, so the summary reuses the prompt the model already read", () => {
    const turns = [ask(0, "Read the report"), answer(1, "x".repeat(500_000))];

    expect(fitsUncut(turns, 800_000)).toBe(true);
    expect(fittedForSummary(turns, 800_000)).toBe(turns);
  });

  it("shortens large tool results so the summary request fits", () => {
    const turns = [ask(0, "Read the report"), answer(1, "x".repeat(1_000_000))];

    const fitted = fittedForSummary(turns, 160_000);

    expect(fitted).toHaveLength(2);
    const output = fitted[1]?.role === "assistant" ? fitted[1].rounds[0]?.toolResults[0]?.output : null;
    expect(output?.length).toBeLessThan(summaryToolOutputChars + 300);
    expect(turnsTokens(fitted)).toBeLessThan(turnsTokens(turns) / 100);
  });

  it("drops the oldest turns when it still does not fit, and starts on a person's message", () => {
    const turns = [ask(0, "a".repeat(4_000)), answer(1, "b".repeat(4_000)), ask(2, "c".repeat(400)), answer(3, "ok")];

    const fitted = fittedForSummary(turns, 500);

    expect(fitted.map((turn) => turn.seq)).toEqual([2, 3]);
  });

  it("sends attached files to the summary as shortened text, never the whole PDF", () => {
    const turns: ProviderTurn[] = [
      {
        role: "user",
        blocks: [
          {
            type: "document",
            name: "report.pdf",
            mime: "application/pdf",
            base64: "JVBERi0",
            text: "p".repeat(300_000),
            pages: 120,
          },
          { type: "file_text", name: "sheet.xlsx", text: "s".repeat(300_000) },
          { type: "text", text: "Read both files." },
        ],
        seq: 0,
      },
      answer(1, "Read."),
    ];

    const fitted = fittedForSummary(turns, 160_000);

    const blocks = fitted[0]?.role === "user" ? fitted[0].blocks : [];
    expect(blocks.map((block) => block.type)).toEqual(["file_text", "file_text", "text"]);
    for (const block of blocks.slice(0, 2)) {
      expect(block.type === "file_text" ? block.text.length : 0).toBeLessThan(summaryAttachmentChars + 200);
      expect(block.type === "file_text" ? block.text : "").toContain("File cut for the summary");
    }
    expect(blocks[2]).toEqual({ type: "text", text: "Read both files." });
  });
});
