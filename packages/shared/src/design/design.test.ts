import { describe, expect, it } from "vitest";
import {
  Design,
  blankDesign,
  designBounds,
  designDeviceFor,
  designFileIds,
  designFontsUsed,
  designFrameByReference,
  designFrameGap,
  designFrameLinks,
  designFrameSize,
  designLimits,
  designSectionGap,
  designSectionPadding,
  designSearchText,
  nextFramePlace,
  nextDesignFrameNumber,
  nextSectionFramePlace,
  renameDesignFiles,
  resolveDesignLinks,
  separateDesignSections,
} from "./design.ts";
import { editDesign } from "./edit.ts";
import { designMoves } from "./moves.ts";
import { designSpec, newDesignFrameId } from "../editable/design.ts";
import { editableArtifactText, editableFileIds } from "../editable.ts";

const design = Design.parse({
  schemaVersion: 1,
  css: ".moss-frame{font-family:Inter} .hero{background:url(moss-file:file_0123456789abcdef)}",
  start: "f_welcome",
  frames: [
    {
      id: "f_welcome",
      name: "Welcome",
      device: "phone",
      x: 0,
      y: 0,
      width: 375,
      height: 812,
      html: '<h1>Plan a week of meals</h1><button data-link="f_account">Get started</button>',
    },
    {
      id: "f_account",
      name: "Create account",
      device: "phone",
      x: 455,
      y: 0,
      width: 375,
      height: 812,
      html: '<h1>Create your account</h1><img src="moss-file:file_fedcba9876543210" alt="">',
    },
  ],
});

describe("Design", () => {
  it("keeps frames with their place, size and HTML, and refuses a start that is not a frame", () => {
    expect(design.frames).toHaveLength(2);
    expect(Design.safeParse({ ...design, start: "f_missing" }).success).toBe(false);
    expect(Design.safeParse({ ...design, start: null }).success).toBe(true);
  });

  it("refuses two frames with one id, no frames, and sizes outside 120 to 8000", () => {
    const [first] = design.frames;
    expect(Design.safeParse({ ...design, frames: [first, first] }).success).toBe(false);
    expect(Design.safeParse({ ...design, frames: [], start: null }).success).toBe(false);
    expect(Design.safeParse({ ...design, frames: [{ ...first, width: 80 }] }).success).toBe(false);
    expect(Design.safeParse({ ...design, frames: [{ ...first, height: 9000 }] }).success).toBe(false);
    expect(Design.safeParse({ ...design, frames: [{ ...first, id: "s_slide1" }] }).success).toBe(false);
  });

  it("keeps a css of up to 600,000 characters and refuses a longer one", () => {
    expect(designLimits.css).toBe(600_000);
    expect(Design.safeParse({ ...design, css: "a".repeat(designLimits.css) }).success).toBe(true);
    expect(Design.safeParse({ ...design, css: "a".repeat(designLimits.css + 1) }).success).toBe(false);
  });
});

describe("frame sizes", () => {
  it("gives each device its size and keeps a custom one", () => {
    expect(designFrameSize("phone")).toEqual({ width: 375, height: 812 });
    expect(designFrameSize("tablet")).toEqual({ width: 834, height: 1194 });
    expect(designFrameSize("desktop", { width: 999 })).toEqual({ width: 1440, height: 900 });
    expect(designFrameSize("custom", { width: 1280, height: 3200 })).toEqual({ width: 1280, height: 3200 });
    expect(designDeviceFor({ width: 834, height: 1194 })).toBe("tablet");
    expect(designDeviceFor({ width: 1280, height: 3200 })).toBe("custom");
  });

  it("finds the box around every frame and puts a new frame to the right of it", () => {
    expect(designBounds(design.frames)).toEqual({ x: 0, y: 0, width: 830, height: 812 });
    expect(designBounds([])).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    expect(nextFramePlace(design.frames)).toEqual({ x: 910, y: 0 });
    expect(nextFramePlace([])).toEqual({ x: 0, y: 0 });
  });
});

describe("links", () => {
  it("lists the frames a frame links to and resolves names to ids", () => {
    expect(designFrameLinks(design.frames[0]?.html ?? "")).toEqual(["f_account"]);
    const html = "<a data-link=\"Create account\">Next</a><a data-link='Nowhere'>Lost</a>";
    const resolved = resolveDesignLinks(html, (value) => designFrameByReference(design, value)?.id ?? null);
    expect(resolved).toBe("<a data-link=\"f_account\">Next</a><a data-link='Nowhere'>Lost</a>");
  });

  it("finds a frame by id or by a name only one frame has", () => {
    expect(designFrameByReference(design, "f_account")?.name).toBe("Create account");
    expect(designFrameByReference(design, " welcome ")?.id).toBe("f_welcome");
    const twins = { frames: [...design.frames, { ...design.frames[0]!, id: "f_welcome2" }] };
    expect(designFrameByReference(twins, "Welcome")).toBeNull();
  });
});

describe("design files and text", () => {
  it("lists and renames the files its CSS and frames use, and the fonts they name", () => {
    expect(designFileIds(design).sort()).toEqual(["file_0123456789abcdef", "file_fedcba9876543210"]);
    const renamed = renameDesignFiles(design, new Map([["file_fedcba9876543210", "file_aaaaaaaaaaaaaaaa"]]));
    expect(renamed.frames[1]?.html).toContain("moss-file:file_aaaaaaaaaaaaaaaa");
    expect(designFontsUsed(design)).toEqual(["Inter"]);
  });

  it("searches frame names and their text, through the editable spec", () => {
    expect(designSearchText(design)).toBe(
      "Welcome\nPlan a week of meals\nGet started\nCreate account\nCreate your account",
    );
    const raw = JSON.stringify(design);
    expect(editableArtifactText("design", raw)).toContain("Create your account");
    expect(editableFileIds("design", raw)).toHaveLength(2);
  });

  it("starts empty with one phone frame that is also the start", () => {
    const id = newDesignFrameId();
    expect(id).toMatch(/^f_[0-9a-z]{10}$/);
    const blank = designSpec.empty();
    expect(Design.safeParse(blank).success).toBe(true);
    expect(blank.start).toBe(blank.frames[0]?.id);
    expect(blankDesign("f_first01").frames[0]).toMatchObject({ device: "phone", width: 375, height: 812 });
  });
});

describe("design sections and frame numbers", () => {
  const frame = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    name: id,
    device: "phone",
    x: 0,
    y: 0,
    width: 375,
    height: 812,
    html: "",
    ...extra,
  });

  it("gives a frame that repeats a number the next free one, the same way on every screen", () => {
    const parsed = Design.parse({
      schemaVersion: 2,
      css: "",
      start: null,
      sections: [],
      frames: [frame("f_aaaa", { number: 1 }), frame("f_bbbb", { number: 1 }), frame("f_cccc", { number: 2 })],
    });
    expect(parsed.frames.map((item) => item.number)).toEqual([1, 3, 2]);
  });

  it("takes a frame out of a section that someone deleted", () => {
    const parsed = Design.parse({
      schemaVersion: 2,
      css: "",
      start: null,
      sections: [{ id: "s_keep", name: "Sign in" }],
      frames: [frame("f_aaaa", { section: "s_keep" }), frame("f_bbbb", { section: "s_gone" })],
    });
    expect(parsed.frames.map((item) => item.section)).toEqual(["s_keep", null]);
  });

  it("refuses a design format it does not know", () => {
    expect(Design.safeParse({ schemaVersion: 3, css: "", start: null, frames: [frame("f_aaaa")] }).success).toBe(false);
  });

  it("finds a frame by its number and searches section names and routes", () => {
    const parsed = Design.parse({
      schemaVersion: 2,
      css: "",
      start: null,
      sections: [{ id: "s_auth", name: "Sign in" }],
      frames: [frame("f_aaaa", { number: 7, section: "s_auth", route: "/sign-in" })],
    });
    expect(designFrameByReference(parsed, "#7")?.id).toBe("f_aaaa");
    expect(designFrameByReference(parsed, "#8")).toBeNull();
    expect(designSearchText(parsed)).toContain("Sign in");
    expect(designSearchText(parsed)).toContain("/sign-in");
  });

  it("numbers a new frame after the highest, or with the lowest free number once the highest is at the limit", () => {
    expect(
      nextDesignFrameNumber({ frames: [frame("f_aaaa", { number: 4 }), frame("f_bbbb", { number: 9 })] as never }),
    ).toBe(10);
    expect(
      nextDesignFrameNumber({
        frames: [frame("f_aaaa", { number: 1 }), frame("f_bbbb", { number: 100_000 })] as never,
      }),
    ).toBe(2);
  });

  it("places a frame on its section's row, or below everything for a new section", () => {
    const frames = [
      { x: 0, y: 0, width: 375, height: 812, section: "s_auth" },
      { x: 0, y: 1052, width: 1440, height: 900, section: "s_plan" },
    ];
    expect(nextSectionFramePlace(frames, "s_auth")).toEqual({ x: 455, y: 0 });
    expect(nextSectionFramePlace(frames, "s_new")).toEqual({ x: 0, y: 1952 + 600 });
  });

  const sectioned = (frames: ReturnType<typeof frame>[]) =>
    Design.parse({
      schemaVersion: 2,
      css: "",
      start: null,
      sections: [
        { id: "s_docs", name: "Document" },
        { id: "s_context", name: "Context" },
        { id: "s_news", name: "News" },
      ],
      frames,
    });

  it("moves a section down, with its frames as they were, when the section above grew over it", () => {
    const design = sectioned([
      frame("f_aaaa", { section: "s_docs", width: 1440, height: 900 }),
      frame("f_bbbb", { section: "s_docs", x: 1520, width: 375, height: 2400 }),
      frame("f_cccc", { section: "s_context", y: 1400 }),
      frame("f_dddd", { section: "s_context", x: 455, y: 1500 }),
    ]);
    const separated = separateDesignSections(design);
    const docsBottom = 2400 + designSectionPadding.bottom;
    const contextTop = docsBottom + designSectionGap + designSectionPadding.top;
    expect(separated.frames.map((item) => [item.id, item.x, item.y])).toEqual([
      ["f_aaaa", 0, 0],
      ["f_bbbb", 1520, 0],
      ["f_cccc", 0, contextTop],
      ["f_dddd", 455, contextTop + 100],
    ]);
  });

  it("keeps a section together when each edit adds a row with places counted from the section's own corner", () => {
    const start = sectioned([
      frame("f_aaaa", { section: "s_docs", width: 1440, height: 3000 }),
      frame("f_bbbb", { section: "s_context", x: 1640 }),
    ]);
    const row = (y: number) =>
      [0, 1700].map((x) => ({
        op: "add_frame" as const,
        name: `Row ${y} ${x}`,
        html: "<p>x</p>",
        section: "Context",
        x,
        y,
      }));
    const edited = [1000, 2000, 5000].reduce((design, y) => editDesign(design, row(y)), start);
    expect(edited.frames.slice(1).map((item) => [item.x, item.y])).toEqual([
      [1640, 0],
      [1640, 1000],
      [3340, 1000],
      [1640, 2000],
      [3340, 2000],
      [1640, 5000],
      [3340, 5000],
    ]);
  });

  it("keeps a canvas place inside the section, and a section that grows still pushes the next one", () => {
    const start = sectioned([
      frame("f_aaaa", { section: "s_docs" }),
      frame("f_bbbb", { section: "s_context", x: 600 }),
    ]);
    const inside = editDesign(start, [
      { op: "add_frame", name: "Below", html: "<p>x</p>", section: "Context", x: 600, y: 1000 },
    ]);
    expect(inside.frames.map((item) => [item.x, item.y])).toEqual([
      [0, 0],
      [600, 0],
      [600, 1000],
    ]);
    const grown = editDesign(start, [
      { op: "add_frame", name: "Beside", html: "<p>x</p>", section: "Document", x: 455, y: 0 },
    ]);
    expect(grown.frames[2]).toMatchObject({ x: 455, y: 0 });
    expect(grown.frames[1]?.x).toBe(455 + 375 + designSectionPadding.side * 2 + designFrameGap);
  });

  it("puts frames placed by an old position beside their section, not a whole canvas below it", () => {
    const start = sectioned([
      frame("f_aaaa", { section: "s_docs", y: 9970, width: 572, height: 1788 }),
      frame("f_bbbb", { section: "s_context", y: 12518, width: 360, height: 640 }),
      frame("f_cccc", { section: "s_context", x: 424, y: 12518, width: 360, height: 640 }),
    ]);
    const proposal = (name: string, x: number) => ({
      op: "add_frame" as const,
      name,
      html: "<p>x</p>",
      section: "Context",
      device: "custom" as const,
      width: 360,
      height: 640,
      x,
      y: 9130,
    });
    const operations = [proposal("Proposal A", 0), proposal("Proposal B", 424)];
    const edited = editDesign(start, operations);
    expect(edited.frames.map((item) => [item.x, item.y])).toEqual([
      [0, 9970],
      [0, 13238],
      [424, 13238],
      [0, 12518],
      [424, 12518],
    ]);
    expect(designMoves(start, edited, operations)).toEqual({
      sections: [{ section: "Context", from: { x: 0, y: 12518 }, to: { x: 0, y: 13238 } }],
      frames: [
        { frame: "#4", name: "Proposal A", asked: { x: 0, y: 9130 }, at: { x: 0, y: 12518 } },
        { frame: "#5", name: "Proposal B", asked: { x: 424, y: 9130 }, at: { x: 424, y: 12518 } },
      ],
    });
  });

  it("says which sections moved to make room, and nothing when every frame is where it was asked", () => {
    const start = sectioned([
      frame("f_aaaa", { section: "s_docs" }),
      frame("f_bbbb", { section: "s_context", y: 1572 }),
    ]);
    const grow = [{ op: "add_frame" as const, name: "Row 2", html: "<p>x</p>", section: "Document", x: 0, y: 892 }];
    const grown = editDesign(start, grow);
    const moved = grown.frames[1]?.y ?? 0;
    expect(moved).toBe(892 + 812 + designSectionPadding.bottom + designSectionGap + designSectionPadding.top);
    expect(designMoves(start, grown, grow)).toEqual({
      sections: [{ section: "Context", from: { x: 0, y: 1572 }, to: { x: 0, y: moved } }],
      frames: [],
    });

    const pair = sectioned([
      frame("f_aaaa", { section: "s_docs", width: 1440 }),
      frame("f_bbbb", { section: "s_context", x: 1640 }),
    ]);
    const copy = [{ op: "duplicate_frame" as const, frame: "f_aaaa", name: "Copy", x: 1520, y: 0 }];
    const copied = editDesign(pair, copy);
    expect(designMoves(pair, copied, copy)?.sections).toEqual([
      { section: "Context", from: { x: 1640, y: 0 }, to: { x: copied.frames[1]?.x, y: 0 } },
    ]);
    const stacked = sectioned([
      frame("f_aaaa", { section: "s_docs" }),
      frame("f_bbbb", { section: "s_context", y: 1572 }),
      frame("f_cccc", { section: "s_context", x: 455, y: 1572 }),
    ]);
    const both = [...grow, { op: "duplicate_frame" as const, frame: "f_bbbb", name: "Copy", x: 910, y: 1572 }];
    expect(designMoves(stacked, editDesign(stacked, both), both)?.sections).toEqual([
      { section: "Context", from: { x: 0, y: 1572 }, to: { x: 0, y: moved } },
    ]);

    const quiet = [{ op: "move_frame" as const, frame: "f_bbbb", x: 100, y: 1572 }];
    expect(designMoves(start, editDesign(start, quiet), quiet)).toBeNull();
  });

  it("keeps sections that sit side by side or apart, and moves a section that overlaps its row neighbour to the right", () => {
    const apart = sectioned([
      frame("f_aaaa", { section: "s_docs" }),
      frame("f_bbbb", { section: "s_context", x: 600 }),
      frame("f_cccc", { section: "s_news", y: 1200 }),
    ]);
    expect(separateDesignSections(apart)).toBe(apart);

    const touching = sectioned([
      frame("f_aaaa", { section: "s_docs" }),
      frame("f_bbbb", { section: "s_context", x: 450 }),
    ]);
    const moved = separateDesignSections(touching).frames[1];
    expect([moved?.x, moved?.y]).toEqual([375 + designSectionPadding.side * 2 + designFrameGap, 0]);
  });

  it("keeps two sections on one row when the section above grows over both", () => {
    const design = sectioned([
      frame("f_aaaa", { section: "s_docs", width: 1440, height: 900 }),
      frame("f_bbbb", { section: "s_docs", x: 1520, height: 2300 }),
      frame("f_cccc", { section: "s_context", y: 2390, width: 1440, height: 900 }),
      frame("f_dddd", { section: "s_news", x: 1460, y: 2390, height: 400 }),
    ]);
    const top = 2300 + designSectionPadding.bottom + designSectionGap + designSectionPadding.top;
    expect(separateDesignSections(design).frames.map((item) => [item.x, item.y])).toEqual([
      [0, 0],
      [1520, 0],
      [0, top],
      [1440 + designSectionPadding.side * 2 + designFrameGap, top],
    ]);
  });

  it("pushes each section below every section it lands on, in reading order", () => {
    const design = sectioned([
      frame("f_aaaa", { section: "s_docs", height: 2000 }),
      frame("f_bbbb", { section: "s_context", y: 900 }),
      frame("f_cccc", { section: "s_news", y: 1800 }),
    ]);
    const tops = separateDesignSections(design).frames.map((item) => item.y);
    const first = 2000 + designSectionPadding.bottom + designSectionGap + designSectionPadding.top;
    const second = first + 812 + designSectionPadding.bottom + designSectionGap + designSectionPadding.top;
    expect(tops).toEqual([0, first, second]);
  });
});
