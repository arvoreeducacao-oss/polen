import { describe, expect, it } from "vitest";
import { blankDeckSlide } from "./deck.ts";
import {
  alignDeckFrames,
  deckFramesBounds,
  deckPieceFrame,
  deckTargetFrame,
  distributeDeckFrames,
  sameSizeDeckFrames,
} from "./geometry.ts";

describe("align, distribute and same size", () => {
  const frames = [
    { x: 100, y: 100, w: 100, h: 50 },
    { x: 400, y: 130, w: 60, h: 80 },
    { x: 700, y: 90, w: 120, h: 40 },
  ];

  it("aligns several frames to their shared bounds and one frame to the slide", () => {
    expect(alignDeckFrames(frames, "top").map((frame) => frame.y)).toEqual([90, 90, 90]);
    expect(alignDeckFrames(frames, "right").map((frame) => frame.x + frame.w)).toEqual([820, 820, 820]);
    expect(alignDeckFrames([frames[0]!], "center")[0]?.x).toBe(590);
  });

  it("spreads the middle frames evenly between the outer ones", () => {
    const spread = distributeDeckFrames(frames, "x");
    expect(spread[0]?.x).toBe(100);
    expect(spread[2]?.x).toBe(700);
    expect((spread[1]?.x ?? 0) - 200).toBeCloseTo(700 - ((spread[1]?.x ?? 0) + 60));
  });

  it("gives every frame the size of the first one", () => {
    expect(sameSizeDeckFrames(frames).map((frame) => [frame.w, frame.h])).toEqual([
      [100, 50],
      [100, 50],
      [100, 50],
    ]);
  });

  it("measures the bounds of several frames", () => {
    expect(deckFramesBounds(frames)).toEqual({ x: 100, y: 90, w: 720, h: 120 });
  });
});

describe("piece frames", () => {
  it("draws a piece where the layout puts it until it is placed", () => {
    const slide = blankDeckSlide("image_text", "s_frames01");
    expect(deckPieceFrame(slide, "heading")).toEqual({ x: 96, y: 48, w: 520, h: 204 });
    expect(deckPieceFrame(slide, "image")).toEqual({ x: 664, y: 72, w: 520, h: 544 });
    const placed = { ...slide, placements: { image: { frame: { x: 700, y: 100, w: 400, h: 400 } } } };
    expect(deckTargetFrame(placed, "image")).toEqual({ x: 700, y: 100, w: 400, h: 400 });
  });

  it("spaces the items by how many the slide shows", () => {
    const item = { heading: "Q3", body: "Close", value: "$2.4M" };
    const numbers = { ...blankDeckSlide("big_numbers", "s_frames02"), items: [item, item] };
    expect(deckPieceFrame(numbers, "items.2")).toEqual({ x: 660, y: 300, w: 524, h: 300 });
    const timeline = { ...blankDeckSlide("timeline", "s_frames03"), items: [item, item, item, item] };
    expect(deckPieceFrame(timeline, "items.3")).toEqual({ x: 640, y: 308, w: 248, h: 308 });
  });
});
