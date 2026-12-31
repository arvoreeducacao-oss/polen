import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Design, type DesignFrame } from "@polen/shared";
import { liveRoomSnapshot, liveRoomState } from "@polen/shared/live-room";
import { roomDesignOf } from "./copy-changes.ts";
import { oldDesignFrame, restoreDesignFrame } from "./restore-frame.ts";

function frame(id: string, name: string, number: number, html = `<h1>${name}</h1>`): DesignFrame {
  return { id, name, device: "phone", x: number * 400, y: 0, width: 375, height: 812, html, number };
}

const earlier = Design.parse({
  schemaVersion: 2,
  css: "",
  start: "f_welcome",
  frames: [frame("f_welcome", "Welcome", 1, "<h1>Plan a week of meals</h1>"), frame("f_plans", "Plans", 2)],
});

function roomWith(design: Design): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, liveRoomState("design", design));
  return doc;
}

function framesIn(doc: Y.Doc) {
  const snapshot = liveRoomSnapshot(doc);
  return (snapshot ? roomDesignOf(snapshot) : null)?.frames ?? [];
}

describe("restoreDesignFrame", () => {
  it("brings back one frame as it was and leaves the others and its place on the canvas alone", () => {
    const doc = roomWith(
      Design.parse({
        ...earlier,
        frames: [
          { ...frame("f_welcome", "Start", 1, "<h1>Northwind meals</h1>"), x: 900, y: 300 },
          frame("f_plans", "Plans", 2, "<h1>Plans for teams</h1>"),
        ],
      }),
    );
    const old = oldDesignFrame(JSON.stringify(earlier), "f_welcome");
    expect(old).not.toBeNull();
    expect(restoreDesignFrame(doc, old!)).toBe(true);
    const [welcome, plans] = framesIn(doc);
    expect(welcome).toMatchObject({ name: "Welcome", html: "<h1>Plan a week of meals</h1>", x: 900, y: 300 });
    expect(plans?.html).toBe("<h1>Plans for teams</h1>");
  });

  it("puts back a frame deleted since, with its number", () => {
    const doc = roomWith(Design.parse({ ...earlier, start: "f_plans", frames: [earlier.frames[1]!] }));
    expect(restoreDesignFrame(doc, earlier.frames[0]!)).toBe(true);
    expect(framesIn(doc).map((item) => [item.id, item.number])).toEqual([
      ["f_plans", 2],
      ["f_welcome", 1],
    ]);
  });

  it("finds nothing in a version that is not a design", () => {
    expect(oldDesignFrame("not json", "f_welcome")).toBeNull();
    expect(oldDesignFrame(JSON.stringify(earlier), "f_missing")).toBeNull();
  });
});
