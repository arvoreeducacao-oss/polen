import { describe, expect, it } from "vitest";
import {
  besideOf,
  fitted,
  keptPicture,
  pinchedPicture,
  slideAxis,
  slideEnd,
  tappedTwice,
  wholePicture,
} from "./picture-view.ts";

const area = { width: 390, height: 600 };
const wide = fitted({ width: 1560, height: 800 }, area);
const both = { before: true, after: true };

describe("an image under the fingers", () => {
  it("opens whole and in the middle, and a small one keeps its size", () => {
    expect(wide).toEqual({ width: 390, height: 200 });
    expect(wholePicture(wide, area)).toEqual({ scale: 1, x: 0, y: 200 });
    expect(fitted({ width: 40, height: 40 }, area)).toEqual({ width: 40, height: 40 });
  });

  it("grows around the fingers, never smaller than whole, and does not leave the edge behind", () => {
    const pinch = { factor: 4, from: { x: 195, y: 300 }, to: { x: 195, y: 300 } };
    const near = pinchedPicture(wholePicture(wide, area), pinch, wide, area);
    expect(near).toEqual({ scale: 4, x: -585, y: -100 });
    expect(keptPicture({ ...near, x: 500 }, wide, area).x).toBe(0);
    expect(pinchedPicture(near, { ...pinch, factor: 0.01 }, wide, area)).toEqual(wholePicture(wide, area));
    expect(pinchedPicture(near, { ...pinch, factor: 100 }, wide, area).scale).toBe(5);
  });

  it("comes closer with two taps and goes back with two more", () => {
    const near = tappedTwice(wholePicture(wide, area), { x: 390, y: 300 }, wide, area);
    expect(near.scale).toBe(2.5);
    expect(near.x).toBe(-585);
    expect(tappedTwice(near, { x: 10, y: 10 }, wide, area)).toEqual(wholePicture(wide, area));
  });

  it("tells a drag to the side from a pull down", () => {
    expect(slideAxis({ x: 4, y: 4 }, 10)).toBeNull();
    expect(slideAxis({ x: -30, y: 12 }, 10)).toBe("side");
    expect(slideAxis({ x: 5, y: 40 }, 10)).toBe("down");
    expect(slideAxis({ x: 5, y: -40 }, 10)).toBeNull();
  });

  it("goes to the next image when the drag is long or quick, and stays at the last one", () => {
    const side = { axis: "side" as const, width: 390, ms: 600, steps: both };
    expect(slideEnd({ ...side, moved: -180 })).toBe("after");
    expect(slideEnd({ ...side, moved: 180 })).toBe("before");
    expect(slideEnd({ ...side, moved: -60 })).toBe("stay");
    expect(slideEnd({ ...side, moved: -60, ms: 80 })).toBe("after");
    expect(slideEnd({ ...side, moved: -180, steps: { before: true, after: false } })).toBe("stay");
  });

  it("closes when it is pulled down far enough", () => {
    const down = { axis: "down" as const, width: 390, ms: 600, steps: both };
    expect(slideEnd({ ...down, moved: 140 })).toBe("close");
    expect(slideEnd({ ...down, moved: 60 })).toBe("stay");
    expect(slideEnd({ ...down, moved: 60, ms: 60 })).toBe("close");
  });

  it("finds the images on each side in the folder", () => {
    const folder = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(besideOf(folder, "b")).toEqual({ before: { id: "a" }, after: { id: "c" } });
    expect(besideOf(folder, "a").before).toBeNull();
    expect(besideOf(folder, "z")).toEqual({ before: null, after: null });
  });
});
