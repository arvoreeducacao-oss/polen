import { Design } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { frameGroups, sectionBoxes, sectionPadding, sectionTitleReplacesNames } from "./sections.ts";

const frame = (id: string, x: number, y: number, section: string | null) => ({
  id,
  name: id,
  device: "phone",
  x,
  y,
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
    { id: "s_auth", name: "Sign in" },
    { id: "s_empty", name: "Empty" },
    { id: "s_plan", name: "Plan" },
  ],
  frames: [
    frame("f_loose", 2000, 0, null),
    frame("f_signin", 0, 0, "s_auth"),
    frame("f_forgot", 455, 0, "s_auth"),
    frame("f_week", 0, 1212, "s_plan"),
  ],
});

describe("sections on the canvas", () => {
  it("draws a box around each section's frames, with room for the frame names above them", () => {
    const boxes = sectionBoxes(design, design.frames);
    expect(boxes.map((box) => [box.name, box.count])).toEqual([
      ["Sign in", 2],
      ["Plan", 1],
    ]);
    expect(boxes[0]?.bounds).toEqual({
      x: -sectionPadding.side,
      y: -sectionPadding.top,
      width: 830 + sectionPadding.side * 2,
      height: 812 + sectionPadding.top + sectionPadding.bottom,
    });
  });

  it("lets the section title stand for its frames' names once the names no longer fit in the section", () => {
    expect(sectionTitleReplacesNames(0.05)).toBe(true);
    expect(sectionTitleReplacesNames(0.15)).toBe(true);
    expect(sectionTitleReplacesNames(0.25)).toBe(false);
  });

  it("follows a frame while it is dragged", () => {
    const dragged = design.frames.map((item) => (item.id === "f_week" ? { ...item, x: 300 } : item));
    expect(sectionBoxes(design, dragged)[1]?.bounds.x).toBe(300 - sectionPadding.side);
  });
});

describe("frames in the panel", () => {
  it("lists frames out of a section first, then each section with frames in order", () => {
    expect(
      frameGroups(design).map((group) => [group.section?.name ?? null, group.frames.map((item) => item.id)]),
    ).toEqual([
      [null, ["f_loose"]],
      ["Sign in", ["f_signin", "f_forgot"]],
      ["Plan", ["f_week"]],
    ]);
  });

  it("has a single group without a section header when the design has no sections", () => {
    const plain = Design.parse({
      ...design,
      sections: [],
      frames: design.frames.map((item) => ({ ...item, section: null })),
    });
    expect(frameGroups(plain)).toHaveLength(1);
    expect(frameGroups(plain)[0]?.section).toBeNull();
  });
});
