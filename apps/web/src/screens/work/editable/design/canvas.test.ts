import { Design, designLimits, maxEditableArtifactBytes } from "@polen/shared";
import { describe, expect, it } from "vitest";
import {
  centerOn,
  clampZoom,
  fitView,
  minimapMap,
  minimapRect,
  minimapToWorld,
  pinchView,
  toScreen,
  toWorld,
  unionBounds,
  visibleWorld,
  canvasGrid,
  wheelZoomFactor,
  zoomAt,
  zoomStep,
} from "./canvas-math.ts";
import {
  addFrame,
  deleteFrame,
  designDeck,
  duplicateFrame,
  frameDeck,
  frameIsEmpty,
  moveFrame,
  renameFrame,
  setStart,
  frameRoom,
} from "./frames.ts";

const design = Design.parse({
  schemaVersion: 1,
  css: ".moss-frame{background:#fff8f1}",
  start: "f_welcome",
  frames: [
    { id: "f_welcome", name: "Welcome", device: "phone", x: 0, y: 0, width: 375, height: 812, html: "<h1>Hi</h1>" },
    { id: "f_account", name: "Create account", device: "phone", x: 455, y: 0, width: 375, height: 812, html: "" },
    {
      id: "f_landing",
      name: "Landing",
      device: "desktop",
      x: 0,
      y: 1000,
      width: 1440,
      height: 900,
      html: "<h1>Land</h1>",
    },
  ],
});

describe("canvas math", () => {
  it("zooms around the pointer and keeps the world point under it", () => {
    const view = { x: 100, y: 50, zoom: 1 };
    const point = { x: 300, y: 250 };
    const before = toWorld(view, point);
    const next = zoomAt(view, 2, point);
    expect(next.zoom).toBe(2);
    expect(toWorld(next, point)).toEqual(before);
    expect(toScreen(next, before)).toEqual(point);
    expect(zoomAt(view, 99, point).zoom).toBe(4);
    expect(clampZoom(0.001)).toBe(0.05);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it("zooms in on a wheel up and out on a wheel down, in steps from the buttons", () => {
    expect(wheelZoomFactor(-100)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100)).toBeLessThan(1);
    expect(wheelZoomFactor(-100)).toBeCloseTo(1.254, 2);
    expect(wheelZoomFactor(-240)).toBeCloseTo(1.35, 1);
    expect(wheelZoomFactor(10_000)).toBeGreaterThan(0.68);
    expect(zoomStep(1, 1)).toBe(1.5);
    expect(zoomStep(1, -1)).toBe(0.75);
    expect(zoomStep(0.34, 1)).toBe(0.5);
    expect(zoomStep(4, 1)).toBe(4);
  });

  it("follows a pinch on the trackpad, which doubles the zoom every 50 units", () => {
    expect(wheelZoomFactor(-10, true) ** 5).toBeCloseTo(2, 8);
    expect(wheelZoomFactor(10, true) * wheelZoomFactor(-10, true)).toBeCloseTo(1, 8);
    expect(wheelZoomFactor(-120, true)).toBe(wheelZoomFactor(-120));
  });

  it("keeps the dots of the background on the same spots of the canvas while it pans and zooms", () => {
    expect(canvasGrid({ x: 0, y: 0, zoom: 1 })).toEqual({ step: 20, x: 10, y: 10 });
    expect(canvasGrid({ x: 7, y: -3, zoom: 1 })).toEqual({ step: 20, x: 17, y: 7 });
    for (const zoom of [0.05, 0.12, 0.3, 0.7, 1.4, 1.5, 4]) {
      const grid = canvasGrid({ x: 33, y: 5, zoom });
      expect(grid.step).toBeGreaterThan(14);
      expect(grid.step).toBeLessThan(28.5);
      const level = Math.log2(grid.step / zoom / 20);
      expect(level).toBeCloseTo(Math.round(level), 8);
      const dots = (33 - (grid.x + grid.step / 2)) / grid.step;
      expect(dots).toBeCloseTo(Math.round(dots), 8);
    }
  });

  it("fits every frame in the viewport, never above 100%", () => {
    const view = fitView({ x: 0, y: 0, width: 1440, height: 1900 }, { width: 760, height: 760 });
    expect(view.zoom).toBeCloseTo((760 - 112) / 1900, 5);
    const small = fitView({ x: 0, y: 0, width: 375, height: 812 }, { width: 2000, height: 2000 });
    expect(small.zoom).toBe(1);
    expect(small.x).toBe((2000 - 375) / 2);
    expect(fitView({ x: 0, y: 0, width: 0, height: 0 }, { width: 500, height: 500 })).toEqual({
      x: 56,
      y: 56,
      zoom: 1,
    });
  });

  it("knows what part of the world is on screen and centers on a point", () => {
    const view = { x: -100, y: -200, zoom: 0.5 };
    expect(visibleWorld(view, { width: 400, height: 300 })).toEqual({ x: 200, y: 400, width: 800, height: 600 });
    const centered = centerOn(view, { width: 400, height: 300 }, { x: 1000, y: 1000 });
    expect(toScreen(centered, { x: 1000, y: 1000 })).toEqual({ x: 200, y: 150 });
  });

  it("pinches around the middle of two fingers and follows them when they move together", () => {
    const start = { x: 0, y: 0, zoom: 1 };
    const spread = pinchView(
      start,
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ],
      [
        { x: 50, y: 100 },
        { x: 250, y: 100 },
      ],
    );
    expect(spread.zoom).toBe(2);
    expect(toScreen(spread, { x: 150, y: 100 })).toEqual({ x: 150, y: 100 });
    const slide = pinchView(
      start,
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ],
      [
        { x: 130, y: 140 },
        { x: 230, y: 140 },
      ],
    );
    expect(slide).toEqual({ x: 30, y: 40, zoom: 1 });
  });

  it("maps the world into the minimap and back", () => {
    const world = unionBounds({ x: 0, y: 0, width: 1440, height: 1900 }, { x: -200, y: -100, width: 300, height: 300 });
    expect(world).toEqual({ x: -200, y: -100, width: 1640, height: 2000 });
    const map = minimapMap(world, { width: 160, height: 100 });
    const rect = minimapRect(map, world);
    expect(rect.height).toBeCloseTo(84, 5);
    expect(rect.y).toBeCloseTo(8, 5);
    const back = minimapToWorld(map, { x: rect.x, y: rect.y });
    expect(back.x).toBeCloseTo(-200, 6);
    expect(back.y).toBeCloseTo(-100, 6);
  });
});

describe("frame changes", () => {
  it("says a frame fits, or whether the count or the saved size stops it", () => {
    expect(frameRoom(design)).toBe("fits");
    const crowded = Design.parse({
      ...design,
      start: null,
      frames: Array.from({ length: designLimits.frames }, (_, index) => ({
        ...design.frames[0],
        id: `f_${String(index).padStart(4, "0")}`,
        number: index + 1,
      })),
    });
    expect(frameRoom(crowded)).toBe("count");
    const quoted = { ...design.frames[0]!, html: '"'.repeat(maxEditableArtifactBytes / 2) };
    expect(frameRoom(design, quoted)).toBe("size");
    expect(frameRoom(design, { ...quoted, html: "x".repeat(maxEditableArtifactBytes / 2) })).toBe("fits");
  });

  it("moves a frame to whole pixels and leaves the design alone when nothing moved", () => {
    expect(moveFrame(design, "f_account", 500.4, -20.6).frames[1]).toMatchObject({ x: 500, y: -21 });
    expect(moveFrame(design, "f_account", 455, 0)).toBe(design);
    expect(moveFrame(design, "f_missing", 1, 1)).toBe(design);
  });

  it("adds an empty frame of a device or custom size to the right of the others", () => {
    const phone = addFrame(design, { device: "tablet", name: "Frame 4" }, "f_new1");
    expect(phone.frames[3]).toEqual({
      id: "f_new1",
      name: "Frame 4",
      device: "tablet",
      width: 834,
      height: 1194,
      x: 1520,
      y: 0,
      html: "",
      number: 4,
      section: null,
    });
    const custom = addFrame(
      design,
      { device: "custom", size: { width: 1280, height: 3200 }, name: "Long page" },
      "f_new2",
    );
    expect(custom.frames[3]).toMatchObject({ device: "custom", width: 1280, height: 3200 });
  });

  it("duplicates a frame next to it on its row, right after it in the list", () => {
    const next = duplicateFrame(design, "f_welcome", "f_copy1", "Welcome copy");
    expect(next.frames.map((frame) => frame.id)).toEqual(["f_welcome", "f_copy1", "f_account", "f_landing"]);
    expect(next.frames[1]).toMatchObject({ name: "Welcome copy", x: 910, y: 0, html: "<h1>Hi</h1>" });
    const below = duplicateFrame(design, "f_landing", "f_copy2", "Landing copy");
    expect(below.frames[3]).toMatchObject({ x: 1520, y: 1000 });
  });

  it("renames, deletes and sets the start, keeping one frame and a start that exists", () => {
    expect(renameFrame(design, "f_account", "  Sign up  ").frames[1]?.name).toBe("Sign up");
    expect(renameFrame(design, "f_account", "   ")).toBe(design);
    const deleted = deleteFrame(design, "f_welcome");
    expect(deleted.frames).toHaveLength(2);
    expect(deleted.start).toBe("f_account");
    const one = Design.parse({ ...design, frames: [design.frames[0]], start: "f_welcome" });
    expect(deleteFrame(one, "f_welcome")).toBe(one);
    expect(setStart(design, "f_landing").start).toBe("f_landing");
    expect(setStart(design, "f_missing")).toBe(design);
  });

  it("hands each frame to the slide frame as a one-slide deck with the design css", () => {
    expect(frameDeck(design.css, design.frames[0]!)).toEqual({
      schemaVersion: 1,
      css: ".moss-frame{background:#fff8f1}",
      slides: [{ id: "s_frame", html: "<h1>Hi</h1>", notes: "", transition: "none" }],
    });
    expect(designDeck(design).slides).toHaveLength(3);
    expect(frameIsEmpty(design.frames[1]!)).toBe(true);
    expect(frameIsEmpty({ html: " <!-- later --> " })).toBe(true);
    expect(frameIsEmpty(design.frames[0]!)).toBe(false);
  });
});
