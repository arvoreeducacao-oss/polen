import { describe, expect, it } from "vitest";
import { frameLabelMode, framesWithCoveredLabels, mountedFrameIds, sameFrameIds } from "./frame-visibility.ts";

const viewport = { width: 1000, height: 800 };
const phone = (id: string, x: number, y = 0) => ({ id, x, y, width: 375, height: 812 });
const desktop = (id: string, x: number, y = 0) => ({ id, x, y, width: 1366, height: 1000 });

describe("frames that open their live page", () => {
  it("opens frames on screen and near it at full size, and leaves far ones as pictures", () => {
    const frames = [phone("f_near", 0), phone("f_right", 1200), phone("f_far", 6000)];
    const mounted = mountedFrameIds(frames, { x: 0, y: 0, zoom: 1 }, viewport);
    expect([...mounted]).toEqual(["f_near", "f_right"]);
  });

  it("leaves frames as pictures while the picture is still sharp", () => {
    const frames = [desktop("f_desktop", 0)];
    expect(mountedFrameIds(frames, { x: 0, y: 0, zoom: 0.17 }, viewport, { pixelRatio: 2 }).size).toBe(0);
    expect(mountedFrameIds(frames, { x: 0, y: 0, zoom: 0.5 }, viewport, { pixelRatio: 1 }).size).toBe(0);
  });

  it("opens the live page once the picture would look blurred", () => {
    const frames = [desktop("f_desktop", 0)];
    const pictureWidth = () => 1920;
    expect(mountedFrameIds(frames, { x: 0, y: 0, zoom: 0.75 }, viewport, { pixelRatio: 2, pictureWidth }).size).toBe(1);
    expect(mountedFrameIds(frames, { x: 0, y: 0, zoom: 0.65 }, viewport, { pixelRatio: 2, pictureWidth }).size).toBe(0);
  });

  it("opens only as many live pages as the area budget allows, nearest to the center first", () => {
    const frames = Array.from({ length: 12 }, (_, index) => desktop(`f_${index}`, index * 1500));
    const view = { x: 0, y: 0, zoom: 1 };
    const wide = { width: 18000, height: 1200 };
    const mounted = mountedFrameIds(frames, view, wide, { areaBudget: 4 * 1366 * 1000 });
    expect([...mounted].sort()).toEqual(["f_4", "f_5", "f_6", "f_7"]);
  });

  it("fits more phones than desktops in the same budget", () => {
    const view = { x: 0, y: 0, zoom: 1 };
    const wide = { width: 40000, height: 1200 };
    const budget = 4 * 1366 * 1000;
    const phones = Array.from({ length: 20 }, (_, index) => phone(`p_${index}`, index * 455));
    const desktops = Array.from({ length: 20 }, (_, index) => desktop(`d_${index}`, index * 1500));
    expect(mountedFrameIds(phones, view, wide, { areaBudget: budget }).size).toBeGreaterThan(
      mountedFrameIds(desktops, view, wide, { areaBudget: budget }).size * 3,
    );
  });

  it("opens the nearest frame even when it alone is larger than the budget", () => {
    const frames = [{ id: "f_tall", x: 0, y: 0, width: 1440, height: 12000 }];
    expect(mountedFrameIds(frames, { x: 0, y: 0, zoom: 1 }, viewport, { areaBudget: 1 }).size).toBe(1);
  });

  it("opens wanted frames before the picture would blur, still within the budget and nearest first", () => {
    const frames = Array.from({ length: 6 }, (_, index) => desktop(`f_${index}`, index * 1500));
    const wanted = new Set(["f_0", "f_1", "f_5"]);
    const view = { x: 0, y: 0, zoom: 0.3 };
    const wide = { width: 3000, height: 800 };
    const mounted = mountedFrameIds(frames, view, wide, { wanted, areaBudget: 2 * 1366 * 1000 });
    expect([...mounted].sort()).toEqual(["f_1", "f_5"]);
  });

  it("always opens pinned frames, whatever the zoom", () => {
    const frames = [phone("f_selected", 0), phone("f_writing", 9000), phone("f_other", 455)];
    const pinned = new Set(["f_selected", "f_writing"]);
    const mounted = mountedFrameIds(frames, { x: 0, y: 0, zoom: 0.05 }, viewport, { pinned });
    expect([...mounted].sort()).toEqual(["f_selected", "f_writing"]);
  });

  it("keeps a live frame a little longer so panning and zooming do not reload it at the edge", () => {
    const frames = [phone("f_edge", 1700)];
    expect(mountedFrameIds(frames, { x: 0, y: 0, zoom: 1 }, viewport).size).toBe(0);
    expect(mountedFrameIds(frames, { x: 0, y: 0, zoom: 1 }, viewport, { previous: new Set(["f_edge"]) }).size).toBe(1);
    const small = [phone("f_small", 0)];
    expect(mountedFrameIds(small, { x: 0, y: 0, zoom: 0.9 }, viewport).size).toBe(0);
    expect(mountedFrameIds(small, { x: 0, y: 0, zoom: 0.9 }, viewport, { previous: new Set(["f_small"]) }).size).toBe(
      1,
    );
    expect(mountedFrameIds(small, { x: 0, y: 0, zoom: 0.7 }, viewport, { previous: new Set(["f_small"]) }).size).toBe(
      0,
    );
  });

  it("opens only pinned frames before the canvas has a size", () => {
    const frames = [phone("f_a", 0), phone("f_b", 455)];
    const mounted = mountedFrameIds(
      frames,
      { x: 0, y: 0, zoom: 1 },
      { width: 0, height: 0 },
      { pinned: new Set(["f_b"]) },
    );
    expect([...mounted]).toEqual(["f_b"]);
  });

  it("compares two sets of frame ids", () => {
    expect(sameFrameIds(new Set(["a", "b"]), new Set(["b", "a"]))).toBe(true);
    expect(sameFrameIds(new Set(["a"]), new Set(["a", "b"]))).toBe(false);
  });
});

describe("frame labels", () => {
  it("hides the name of a frame too narrow on screen, shows the name, then the device too", () => {
    expect(frameLabelMode(20, false)).toBe("hidden");
    expect(frameLabelMode(60, false)).toBe("name");
    expect(frameLabelMode(200, false)).toBe("full");
  });

  it("always shows the selected frame's name and size", () => {
    expect(frameLabelMode(20, true)).toBe("full");
  });
});

describe("frame labels with a frame right above", () => {
  it("hides the label when the frame above leaves no room for it, and shows it again when zoomed in", () => {
    const frames = [phone("f_top", 0, 0), phone("f_below", 0, 812 + 80), phone("f_side", 455, 0)];
    expect([...framesWithCoveredLabels(frames, 0.15)]).toEqual(["f_below"]);
    expect(framesWithCoveredLabels(frames, 0.5).size).toBe(0);
    expect(frameLabelMode(200, false, true)).toBe("hidden");
    expect(frameLabelMode(200, true, true)).toBe("full");
  });
});
