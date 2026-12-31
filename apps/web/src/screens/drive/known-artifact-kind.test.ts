import { describe, expect, it } from "vitest";
import { maxKnownArtifactKinds, parseKnownKinds, withKnownKind } from "./known-artifact-kind.ts";

describe("the artifact kind remembered for a Drive item", () => {
  it("keeps only valid kinds from what was stored", () => {
    expect(parseKnownKinds(JSON.stringify({ a: "design", b: "nope", c: 3 }))).toEqual({ a: "design" });
    expect(parseKnownKinds("not json")).toEqual({});
    expect(parseKnownKinds(JSON.stringify(["design"]))).toEqual({});
    expect(parseKnownKinds(null)).toEqual({});
  });

  it("moves the item to the end and forgets the oldest past the limit", () => {
    const full = Object.fromEntries(
      Array.from({ length: maxKnownArtifactKinds }, (_, index) => [`item_${index}`, "document" as const]),
    );
    const next = withKnownKind(full, "item_new", "design");
    const ids = Object.keys(next);
    expect(ids).toHaveLength(maxKnownArtifactKinds);
    expect(ids[0]).toBe("item_1");
    expect(ids.at(-1)).toBe("item_new");
    expect(Object.keys(withKnownKind({ a: "document", b: "board" }, "a", "design"))).toEqual(["b", "a"]);
  });
});
