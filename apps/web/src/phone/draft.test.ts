import { describe, expect, it } from "vitest";
import { draftOf } from "./draft.ts";

describe("draftOf", () => {
  it("reads the text a template left for the new chat", () => {
    expect(draftOf({ draft: "Compare the proposals" })).toBe("Compare the proposals");
  });

  it("ignores any other state", () => {
    for (const state of [null, undefined, "text", {}, { draft: 3 }, { draft: "  " }]) expect(draftOf(state)).toBeNull();
  });
});
