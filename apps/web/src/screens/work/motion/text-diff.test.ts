import { describe, expect, it } from "vitest";
import { changedLineCount, collapseUnchanged, diffSequence, diffText, diffWords } from "./text-diff.ts";

describe("diffSequence", () => {
  it("keeps the common start and end and marks the middle", () => {
    expect(diffSequence(["a", "b", "c", "d"], ["a", "x", "c", "d"])).toEqual([
      { change: "same", value: "a" },
      { change: "removed", value: "b" },
      { change: "added", value: "x" },
      { change: "same", value: "c" },
      { change: "same", value: "d" },
    ]);
  });

  it("handles one side being empty", () => {
    expect(diffSequence([], ["a"])).toEqual([{ change: "added", value: "a" }]);
    expect(diffSequence(["a"], [])).toEqual([{ change: "removed", value: "a" }]);
  });
});

describe("diffWords", () => {
  it("marks only the words that changed", () => {
    const result = diffWords("Ship the beta on Friday", "Ship the release on Monday");
    expect(result.before.filter((token) => token.change === "removed").map((token) => token.text)).toEqual([
      "beta",
      "Friday",
    ]);
    expect(result.after.filter((token) => token.change === "added").map((token) => token.text)).toEqual([
      "release",
      "Monday",
    ]);
  });

  it("joins a changed phrase across the spaces inside it", () => {
    const result = diffWords("Owner: Iara", "Owner: Bruno Lima");
    expect(result.after).toEqual([
      { text: "Owner: ", change: "same" },
      { text: "Bruno Lima", change: "added" },
    ]);
  });
});

describe("diffText", () => {
  const before = "# Launch plan\n\nShip the beta on Friday.\nInvite ten teams.\n";
  const after = "# Launch plan\n\nShip the release on Monday.\nInvite ten teams.\nSend the survey.\n";

  it("pairs a changed line and lists new lines as added", () => {
    const lines = diffText(before, after);
    expect(lines.map((line) => line.type)).toEqual(["same", "same", "removed", "added", "same", "added"]);
    const changed = lines[3];
    expect(changed?.type === "added" && changed.tokens.some((token) => token.text === "release")).toBe(true);
    expect(changedLineCount(lines)).toBe(2);
  });

  it("finds nothing when the texts are equal", () => {
    const lines = diffText(before, before);
    expect(lines.every((line) => line.type === "same")).toBe(true);
    expect(changedLineCount(lines)).toBe(0);
  });
});

describe("collapseUnchanged", () => {
  it("hides long runs of unchanged lines and keeps context around a change", () => {
    const before = Array.from({ length: 12 }, (_, index) => `Line ${index + 1}`).join("\n");
    const after = before.replace("Line 9", "Line nine");
    const rows = collapseUnchanged(diffText(before, after), 2);
    expect(rows[0]).toMatchObject({ type: "gap" });
    expect(rows[0]?.type === "gap" ? rows[0].lines.length : 0).toBe(6);
    expect(rows.filter((row) => row.type === "line").length).toBe(7);
    expect(rows.at(-1)).toMatchObject({ type: "line" });
  });

  it("shows a short run instead of a gap", () => {
    const rows = collapseUnchanged(diffText("a\nb\nc", "x\nb\nc"), 0);
    expect(rows.every((row) => row.type === "line")).toBe(true);
  });
});
