import { describe, expect, it } from "vitest";
import { Design, type DesignFrame } from "./design.ts";
import { mergeDesignChange } from "./merge.ts";

const frame = (id: string, number: number, html: string): DesignFrame => ({
  id,
  name: `Frame ${number}`,
  device: "desktop",
  x: number * 1520,
  y: 0,
  width: 1440,
  height: 900,
  html,
  number,
  section: null,
});

const design = (frames: DesignFrame[], css = ".moss-frame{color:#111}"): Design =>
  Design.parse({ schemaVersion: 2, css, start: frames[0]?.id ?? null, sections: [], frames });

const base = design([frame("f_classlist", 1, "<h1>Classes</h1>"), frame("f_classone", 2, "<h1>Class 5A</h1>")]);

const htmlOf = (merged: Design | null) => merged?.frames.map((item) => [item.id, item.number, item.html]);

describe("mergeDesignChange", () => {
  it("keeps a person's change to one frame and the AI's change to another", () => {
    const person = design([frame("f_classlist", 1, "<h1>All classes</h1>"), base.frames[1] as DesignFrame]);
    const wanted = design([base.frames[0] as DesignFrame, frame("f_classone", 2, "<h1>Class 5B</h1>")]);
    expect(htmlOf(mergeDesignChange(base, wanted, person))).toEqual([
      ["f_classlist", 1, "<h1>All classes</h1>"],
      ["f_classone", 2, "<h1>Class 5B</h1>"],
    ]);
  });

  it("refuses when the person and the AI changed the same frame differently", () => {
    const person = design([frame("f_classlist", 1, "<h1>All classes</h1>"), base.frames[1] as DesignFrame]);
    const wanted = design([frame("f_classlist", 1, "<h1>Every class</h1>"), base.frames[1] as DesignFrame]);
    expect(mergeDesignChange(base, wanted, person)).toBeNull();
  });

  it("accepts the same change made by both", () => {
    const same = design([frame("f_classlist", 1, "<h1>All classes</h1>"), base.frames[1] as DesignFrame]);
    expect(htmlOf(mergeDesignChange(base, same, same))).toEqual(htmlOf(same));
  });

  it("refuses to delete or change a frame the person changed or deleted", () => {
    const changed = design([frame("f_classlist", 1, "<h1>All classes</h1>"), base.frames[1] as DesignFrame]);
    const deleting = design([base.frames[1] as DesignFrame]);
    expect(mergeDesignChange(base, deleting, changed)).toBeNull();
    const deleted = design([base.frames[1] as DesignFrame]);
    const changing = design([frame("f_classlist", 1, "<h1>Every class</h1>"), base.frames[1] as DesignFrame]);
    expect(mergeDesignChange(base, changing, deleted)).toBeNull();
  });

  it("adds the AI's new frame after the person's, with the next free number", () => {
    const person = design([...base.frames, frame("f_studentone", 3, "<h1>Student</h1>")]);
    const wanted = design([...base.frames, frame("f_newpathone", 3, "<h1>New path</h1>")]);
    expect(htmlOf(mergeDesignChange(base, wanted, person))).toEqual([
      ["f_classlist", 1, "<h1>Classes</h1>"],
      ["f_classone", 2, "<h1>Class 5A</h1>"],
      ["f_studentone", 3, "<h1>Student</h1>"],
      ["f_newpathone", 4, "<h1>New path</h1>"],
    ]);
  });

  it("refuses when both added a frame with the same id but different html", () => {
    const person = design([...base.frames, frame("f_studentone", 3, "<h1>Student</h1>")]);
    const wanted = design([...base.frames, frame("f_studentone", 3, "<h1>Pupil</h1>")]);
    expect(mergeDesignChange(base, wanted, person)).toBeNull();
    expect(htmlOf(mergeDesignChange(base, person, person))?.at(-1)).toEqual(["f_studentone", 3, "<h1>Student</h1>"]);
  });

  it("refuses instead of renumbering a frame both sides keep", () => {
    const person = design([...base.frames, frame("f_studentone", 3, "<h1>Student</h1>")]);
    const wanted = design([base.frames[0] as DesignFrame, frame("f_classone", 3, "<h1>Class 5B</h1>")]);
    expect(mergeDesignChange(base, wanted, person)).toBeNull();
  });

  it("takes the AI's css when only the AI changed it, and refuses when both did", () => {
    const wanted = design(base.frames, ".moss-frame{color:#222}");
    expect(mergeDesignChange(base, wanted, base)?.css).toBe(".moss-frame{color:#222}");
    const person = design(base.frames, ".moss-frame{color:#333}");
    expect(mergeDesignChange(base, wanted, person)).toBeNull();
    const otherFrame = design([frame("f_classlist", 1, "<h1>All classes</h1>"), base.frames[1] as DesignFrame]);
    expect(mergeDesignChange(base, wanted, otherFrame)?.css).toBe(".moss-frame{color:#222}");
  });
});
