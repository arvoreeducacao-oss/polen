import { describe, expect, it } from "vitest";
import { kindInCachedData } from "./full-page.ts";

describe("the kind of a Drive item that is already in the cache", () => {
  it("finds the item in a folder list and in a search result", () => {
    const folder = [
      { id: "doc_1", kind: "page" },
      { id: "prop_1", kind: "screens" },
    ];
    expect(kindInCachedData([folder], "prop_1")).toBe("screens");
    expect(kindInCachedData([{ items: folder }], "doc_1")).toBe("page");
  });

  it("answers nothing when the item was never listed or the data has another shape", () => {
    expect(kindInCachedData([[{ id: "doc_1", kind: "page" }]], "prop_1")).toBeNull();
    expect(kindInCachedData([undefined, null, "x", 3, { status: "ok" }, [null, 4]], "prop_1")).toBeNull();
    expect(kindInCachedData([[{ id: "prop_1" }]], "prop_1")).toBeNull();
  });
});
