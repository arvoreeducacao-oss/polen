import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axisOf, glideStep, gridTouch } from "./grid-touch.ts";

function setUp(resting = false) {
  const touches = {
    onRest: vi.fn(() => resting),
    onTap: vi.fn(),
    onPan: vi.fn(),
    onGlide: vi.fn(),
    onPinch: vi.fn(),
    onHold: vi.fn(),
    onMark: vi.fn(),
    onMarked: vi.fn(),
  };
  return { touches, touch: gridTouch(touches) };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("touches on the grid", () => {
  it("chooses with a short touch", () => {
    const { touches, touch } = setUp();
    touch.down(1, { x: 50, y: 60 }, 0);
    touch.move(1, { x: 53, y: 61 }, 40);
    touch.up(1, 80);
    expect(touches.onTap).toHaveBeenCalledWith({ x: 50, y: 60 });
    expect(touches.onPan).not.toHaveBeenCalled();
  });

  it("only stops a grid that still glides", () => {
    const { touches, touch } = setUp(true);
    touch.down(1, { x: 50, y: 60 }, 0);
    touch.up(1, 80);
    expect(touches.onTap).not.toHaveBeenCalled();
  });

  it("moves with one finger, straight when the finger goes almost straight", () => {
    const { touches, touch } = setUp();
    touch.down(1, { x: 100, y: 300 }, 0);
    touch.move(1, { x: 101, y: 280 }, 16);
    touch.move(1, { x: 104, y: 250 }, 32);
    touch.move(1, { x: 105, y: 220 }, 48);
    touch.up(1, 50);
    expect(touches.onPan.mock.calls).toEqual([[{ x: 0, y: 30 }], [{ x: 0, y: 30 }]]);
    expect(touches.onGlide.mock.calls[0]?.[0].y).toBeGreaterThan(1);
    expect(touches.onTap).not.toHaveBeenCalled();
  });

  it("marks after a long press", () => {
    const { touches, touch } = setUp();
    touch.down(1, { x: 50, y: 60 }, 0);
    vi.advanceTimersByTime(400);
    touch.move(1, { x: 50, y: 160 }, 500);
    touch.up(1, 600);
    expect(touches.onHold).toHaveBeenCalledWith({ x: 50, y: 60 });
    expect(touches.onMark).toHaveBeenCalledWith({ x: 50, y: 160 });
    expect(touches.onMarked).toHaveBeenCalledOnce();
    expect(touches.onPan).not.toHaveBeenCalled();
  });

  it("comes closer with two fingers", () => {
    const { touches, touch } = setUp();
    touch.down(1, { x: 100, y: 100 }, 0);
    touch.down(2, { x: 200, y: 100 }, 10);
    touch.move(2, { x: 300, y: 100 }, 26);
    expect(touches.onPinch).toHaveBeenCalledWith({ factor: 2, from: { x: 150, y: 100 }, to: { x: 200, y: 100 } });
    touch.up(2, 40);
    touch.up(1, 50);
    expect(touches.onTap).not.toHaveBeenCalled();
  });

  it("slows a glide down until it stops", () => {
    expect(axisOf({ x: 3, y: 40 })).toBe("y");
    expect(axisOf({ x: 30, y: 25 })).toBe("both");
    const step = glideStep({ x: 0, y: 1 }, 16);
    expect(step?.by.y).toBe(16);
    expect(step?.speed.y).toBeLessThan(1);
    expect(glideStep({ x: 0, y: 0.01 }, 16)).toBeNull();
  });
});
