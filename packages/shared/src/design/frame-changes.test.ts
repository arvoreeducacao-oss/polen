import { describe, expect, it } from "vitest";
import { Design, type DesignFrame } from "./design.ts";
import { DesignFrameChanges, designFrameChanges } from "./frame-changes.ts";

function frame(id: string, name: string, number: number, html = `<h1>${name}</h1>`): DesignFrame {
  return { id, name, device: "phone", x: number * 400, y: 0, width: 375, height: 812, html, number };
}

const before = Design.parse({
  schemaVersion: 2,
  css: "",
  start: "f_welcome",
  frames: [frame("f_welcome", "Welcome", 1), frame("f_account", "Create account", 2), frame("f_plans", "Plans", 3)],
});

describe("designFrameChanges", () => {
  it("names the frames added, redrawn and removed, by number", () => {
    const after = Design.parse({
      ...before,
      frames: [
        frame("f_welcome", "Welcome", 1, "<h1>Plan a week of meals</h1>"),
        frame("f_account", "Create account", 2),
        frame("f_checkout", "Checkout", 4),
      ],
    });
    expect(designFrameChanges(before, after)).toEqual([
      { id: "f_welcome", number: 1, name: "Welcome", change: "changed" },
      { id: "f_plans", number: 3, name: "Plans", change: "removed" },
      { id: "f_checkout", number: 4, name: "Checkout", change: "added" },
    ]);
  });

  it("counts a rename or a new size as a change, and not a frame moved on the canvas", () => {
    const moved = before.frames.map((item) => ({ ...item, x: item.x + 80, y: 120 }));
    expect(designFrameChanges(before, { ...before, frames: moved })).toEqual([]);
    const renamed = Design.parse({
      ...before,
      frames: [{ ...before.frames[0]!, name: "Start" }, { ...before.frames[1]!, height: 900 }, before.frames[2]],
    });
    expect(designFrameChanges(before, renamed).map((item) => [item.number, item.change])).toEqual([
      [1, "changed"],
      [2, "changed"],
    ]);
  });

  it("fits a design whose 200 frames were all replaced", () => {
    const full = (prefix: string, offset: number) =>
      Array.from({ length: 200 }, (_, index) => frame(`f_${prefix}${index}`, `Frame ${index}`, offset + index));
    const replaced = designFrameChanges(
      Design.parse({ ...before, start: "f_old0", frames: full("old", 1) }),
      Design.parse({ ...before, start: "f_new0", frames: full("new", 201) }),
    );
    expect(replaced).toHaveLength(400);
    expect(DesignFrameChanges.safeParse(replaced).success).toBe(true);
  });
});
