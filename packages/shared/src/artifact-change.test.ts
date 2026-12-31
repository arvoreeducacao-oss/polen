import { describe, expect, it } from "vitest";
import { artifactChangeBetween, lineChangeBetween, signatureOf } from "./artifact-change.ts";

describe("artifactChangeBetween", () => {
  it("counts what a version added, changed and removed", () => {
    const before = [
      ["b1", "Kickoff on Monday"],
      ["b2", "Owner: Iara"],
      ["b3", "Budget"],
    ] as const;
    const after = [
      ["b1", "Kickoff on Tuesday"],
      ["b2", "Owner: Iara"],
      ["b4", "Risks"],
      ["b5", "Next steps"],
    ] as const;
    expect(artifactChangeBetween("block", before, after)).toEqual({ unit: "block", added: 2, changed: 1, removed: 1 });
  });
});

describe("lineChangeBetween", () => {
  it("pairs a replaced line as a change and counts the rest", () => {
    expect(lineChangeBetween("a\nb\nc", "a\nB\nc\nd")).toEqual({ unit: "line", added: 1, changed: 1, removed: 0 });
    expect(lineChangeBetween("a\nb", "a")).toEqual({ unit: "line", added: 0, changed: 0, removed: 1 });
  });
});

describe("signatureOf", () => {
  it("ignores the fields that change on every save", () => {
    expect(signatureOf({ x: 1, version: 3 }, ["version"])).toBe(signatureOf({ x: 1, version: 9 }, ["version"]));
  });
});
