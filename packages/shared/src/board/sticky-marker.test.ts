import { describe, expect, it } from "vitest";
import { isSticky } from "./elements.ts";
import { boardFromModelInput } from "./model-input.ts";
import { seededIdentity } from "./test-support.ts";

function sticky() {
  const result = boardFromModelInput(
    { elements: [{ id: "q", type: "sticky", text: "Interview five teachers", x: 0, y: 0 }] },
    seededIdentity(),
  );
  if (!result.ok) throw new Error(result.error);
  const note = result.scene.elements[0];
  if (!note) throw new Error("no note");
  return note;
}

describe("sticky marker", () => {
  it("is written under both names so older readers still see a note", () => {
    expect(sticky().customData).toEqual({ polen: "sticky", moss: "sticky" });
  });

  it("is read from either name", () => {
    const note = sticky();
    expect(isSticky({ ...note, customData: { polen: "sticky" } })).toBe(true);
    expect(isSticky({ ...note, customData: { moss: "sticky" } })).toBe(true);
    expect(isSticky({ ...note, customData: {} })).toBe(false);
  });
});
