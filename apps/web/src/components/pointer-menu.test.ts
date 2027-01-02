import { describe, expect, it } from "vitest";
import { menuIndexAfter } from "./pointer-menu.tsx";

describe("menuIndexAfter", () => {
  it("moves one row at a time and stays on the edges", () => {
    expect(menuIndexAfter("ArrowDown", 0, 3)).toBe(1);
    expect(menuIndexAfter("ArrowDown", 2, 3)).toBe(2);
    expect(menuIndexAfter("ArrowUp", 1, 3)).toBe(0);
    expect(menuIndexAfter("ArrowUp", 0, 3)).toBe(0);
  });

  it("enters the menu from either end when no row has the focus", () => {
    expect(menuIndexAfter("ArrowDown", -1, 3)).toBe(0);
    expect(menuIndexAfter("ArrowUp", -1, 3)).toBe(2);
  });

  it("jumps to the first and the last row", () => {
    expect(menuIndexAfter("Home", 2, 3)).toBe(0);
    expect(menuIndexAfter("End", 0, 3)).toBe(2);
  });

  it("leaves other keys and an empty menu alone", () => {
    expect(menuIndexAfter("Enter", 1, 3)).toBe(-1);
    expect(menuIndexAfter("ArrowDown", -1, 0)).toBe(-1);
  });
});
