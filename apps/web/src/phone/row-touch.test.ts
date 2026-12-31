import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { armedSide, touchPath, useRowTouch } from "./row-touch.ts";

describe("touchPath", () => {
  it("tells a still finger, a scroll and a swipe apart", () => {
    expect(touchPath({ dx: 4, dy: 3, startX: 180, swipes: true })).toBe("still");
    expect(touchPath({ dx: 6, dy: 22, startX: 180, swipes: true })).toBe("scroll");
    expect(touchPath({ dx: -30, dy: 6, startX: 180, swipes: true })).toBe("swipe");
  });

  it("leaves the edge of the screen to the back gesture", () => {
    expect(touchPath({ dx: 40, dy: 2, startX: 10, swipes: true })).toBe("scroll");
  });

  it("never swipes a row without side actions", () => {
    expect(touchPath({ dx: -40, dy: 2, startX: 180, swipes: false })).toBe("scroll");
  });
});

describe("touchPath with one side", () => {
  it("swipes only to the side that does something", () => {
    expect(touchPath({ dx: 40, dy: 2, startX: 180, swipes: "right" })).toBe("swipe");
    expect(touchPath({ dx: -40, dy: 2, startX: 180, swipes: "right" })).toBe("scroll");
  });
});

describe("armedSide", () => {
  it("needs a long enough pull", () => {
    expect(armedSide(-60)).toBeNull();
    expect(armedSide(-120)).toBe("left");
    expect(armedSide(120)).toBe("right");
  });
});

describe("useRowTouch", () => {
  const Row = ({ onHold }: { onHold?: () => void }) => createElement("li", useRowTouch({ onHold }));

  it("marks only a row that opens a menu when it is held", () => {
    expect(renderToStaticMarkup(createElement(Row, { onHold: () => undefined }))).toContain("data-holds");
    expect(renderToStaticMarkup(createElement(Row))).not.toContain("data-holds");
  });
});
