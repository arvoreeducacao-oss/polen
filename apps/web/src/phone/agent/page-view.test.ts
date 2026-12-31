import { describe, expect, it } from "vitest";
import { dragged, openingView, pagePoint, pinched, revealed, settled } from "./page-view.ts";

const area = { width: 400, height: 640 };

describe("the page of the agent under a finger", () => {
  it("opens tall enough to read, from the left edge", () => {
    expect(openingView(area)).toEqual({ scale: 0.8, x: 0, y: 0 });
  });

  it("moves until the edge of the page and gives the rest to the scroll", () => {
    const opened = openingView(area);
    expect(dragged(opened, { x: -100, y: -50 }, area)).toEqual({ view: { scale: 0.8, x: -100, y: 0 }, left: -50 });
    expect(dragged(opened, { x: -9000, y: 0 }, area).view.x).toBe(-624);
    const close = settled({ scale: 1.6, x: 0, y: 0 }, area);
    expect(dragged(close, { x: 0, y: -50 }, area)).toEqual({ view: { ...close, y: -50 }, left: 0 });
    expect(dragged({ ...close, y: -620 }, { x: 0, y: -50 }, area).left).toBe(-30);
  });

  it("grows around the fingers and stops at the limits", () => {
    const grown = pinched(openingView(area), { factor: 2, from: { x: 200, y: 320 }, to: { x: 200, y: 320 } }, area);
    expect(grown).toEqual({ scale: 1.6, x: -200, y: -320 });
    const whole = pinched(grown, { factor: 0.01, from: { x: 0, y: 0 }, to: { x: 0, y: 0 } }, area);
    expect(whole).toEqual({ scale: 0.3125, x: 0, y: 195 });
  });

  it("finds the point of the page under the finger", () => {
    expect(pagePoint({ scale: 0.8, x: -100, y: 0 }, { x: 300, y: 400 })).toEqual({ x: 500, y: 500 });
    expect(pagePoint({ scale: 0.3125, x: 0, y: 195 }, { x: 10, y: 10 })).toEqual({ x: 32, y: 0 });
  });

  it("keeps the touched field in sight when the keyboard takes half the screen", () => {
    const short = { width: 400, height: 300 };
    const opened = openingView(area);
    expect(revealed(opened, { x: 100, y: 100 }, short)).toEqual(opened);
    const moved = revealed(opened, { x: 100, y: 600 }, short);
    expect(600 * moved.scale + moved.y).toBeLessThanOrEqual(short.height * 0.7);
  });
});
