import { describe, expect, it } from "vitest";
import { slideBlueprint } from "../blueprint.ts";
import { northwindDeck } from "../test-deck.ts";
import { resizeFrame, slideOwners, snapMove } from "./geometry.ts";

describe("slide owners", () => {
  it("lists every piece once, with the bounds of all its blocks, in layer order", () => {
    const slide = northwindDeck().slides[2]!;
    const owners = slideOwners(slideBlueprint(slide, { index: 2, total: 6, footer: "", editing: true }));
    expect(owners.map((owner) => owner.id)).toEqual(["heading", "items.1", "items.2", "items.3"]);
    const card = slideBlueprint(slide, { index: 2, total: 6, footer: "", editing: true }).blocks.find(
      (block) => block.key === "card-0",
    );
    expect(owners[1]?.frame).toEqual(card?.frame);
    expect(owners.every((owner) => owner.hasText)).toBe(true);
  });
});

describe("snapping", () => {
  it("pulls a frame onto the slide center and another frame's edge, and draws the guides", () => {
    const moving = { x: 537, y: 300, w: 200, h: 100 };
    const other = { x: 96, y: 404, w: 300, h: 80 };
    const snap = snapMove(moving, [other], 6);
    expect(snap.dx).toBe(3);
    expect(snap.dy).toBe(4);
    expect(snap.guides.map((guide) => [guide.axis, guide.at])).toEqual([
      ["x", 640],
      ["y", 404],
    ]);
  });

  it("leaves a frame alone when nothing is close", () => {
    expect(snapMove({ x: 520, y: 150, w: 100, h: 60 }, [], 6)).toEqual({ dx: 0, dy: 0, guides: [] });
  });
});

describe("resizing", () => {
  const start = { x: 100, y: 100, w: 200, h: 100 };

  it("moves only the dragged edges and keeps a minimum size", () => {
    expect(resizeFrame(start, "se", 40, 20, false)).toEqual({ x: 100, y: 100, w: 240, h: 120 });
    expect(resizeFrame(start, "w", 500, 0, false)).toEqual({ x: 284, y: 100, w: 16, h: 100 });
  });

  it("keeps the proportions with Shift", () => {
    expect(resizeFrame(start, "se", 100, 0, true)).toEqual({ x: 100, y: 100, w: 300, h: 150 });
    expect(resizeFrame(start, "nw", -100, 0, true)).toEqual({ x: 0, y: 50, w: 300, h: 150 });
  });
});
