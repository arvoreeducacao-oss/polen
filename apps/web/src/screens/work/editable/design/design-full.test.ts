import { Design } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { splitRequest } from "./design-full.tsx";

const frame = (id: string, section: string | null) => ({
  id,
  name: id,
  device: "phone",
  x: 0,
  y: 0,
  width: 375,
  height: 812,
  html: "",
  section,
});

const design = Design.parse({
  schemaVersion: 2,
  css: "",
  start: null,
  sections: [
    { id: "s_small", name: "Sign in" },
    { id: "s_shelf", name: "Shelf" },
    { id: "s_empty", name: "Empty" },
  ],
  frames: [frame("f_aaaa", "s_small"), frame("f_bbbb", "s_shelf"), frame("f_cccc", "s_shelf"), frame("f_dddd", null)],
});

describe("design full", () => {
  it("offers to move the section of the selected frame", () => {
    expect(splitRequest(design, { section: "s_small" })).toEqual({
      kind: "section",
      name: "Sign in",
      targets: ["f_aaaa"],
    });
  });

  it("offers the biggest section when no frame in a section is selected", () => {
    expect(splitRequest(design, null)).toEqual({ kind: "section", name: "Shelf", targets: ["f_bbbb", "f_cccc"] });
    expect(splitRequest(design, { section: "s_empty" })).toEqual({
      kind: "section",
      name: "Shelf",
      targets: ["f_bbbb", "f_cccc"],
    });
  });

  it("offers to split the whole design when it has no sections", () => {
    const plain = Design.parse({
      ...design,
      sections: [],
      frames: design.frames.map((item) => ({ ...item, section: null })),
    });
    expect(splitRequest(plain, null)).toEqual({ kind: "all", targets: ["f_aaaa", "f_bbbb", "f_cccc", "f_dddd"] });
  });
});
