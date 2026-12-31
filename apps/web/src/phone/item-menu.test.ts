import { describe, expect, it } from "vitest";
import { menuPlace } from "./item-menu.tsx";

const height = 800;

describe("menuPlace", () => {
  it("opens below the row when there is room", () => {
    expect(menuPlace({ row: { top: 200, height: 62 }, entries: 6, height })).toMatchObject({ row: 200, menu: 270 });
  });

  it("opens above a row near the bottom", () => {
    const place = menuPlace({ row: { top: 640, height: 62 }, entries: 6, height });
    expect(place.row).toBe(640);
    expect(place.menu + 6 * 46 + 12).toBeLessThan(place.row);
  });

  it("brings a row that is half off the screen back into view", () => {
    expect(menuPlace({ row: { top: -30, height: 62 }, entries: 4, height }).row).toBe(12);
    const place = menuPlace({ row: { top: 780, height: 62 }, entries: 4, height });
    expect(place.row + 62).toBeLessThanOrEqual(height - 12);
  });

  it("makes room for the line on top of the menu", () => {
    const row = { top: 620, height: 44 };
    const plain = menuPlace({ row, entries: 2, height });
    const noted = menuPlace({ row, entries: 2, note: true, height });
    expect(plain).toMatchObject({ row: 620, menu: 620 + 44 + 8 });
    expect(noted.menu + 2 * 46 + 34 + 12).toBeLessThan(noted.row + 1);
  });

  it("keeps the bar on the screen, over the row and clear of the menu", () => {
    const high = menuPlace({ row: { top: 20, height: 62 }, entries: 2, bar: true, height });
    expect(high.bar).toBe(12);
    expect(high.row).toBeGreaterThanOrEqual(high.bar + 56);
    const low = menuPlace({ row: { top: 700, height: 62 }, entries: 2, bar: true, height });
    expect(low.row).toBe(700);
    expect(low.menu + 2 * 46 + 12).toBeLessThanOrEqual(low.bar);
  });

  it("stays clear of the clock and of the home indicator", () => {
    const edges = { top: 47, bottom: 34 };
    const high = menuPlace({ row: { top: 20, height: 62 }, entries: 2, bar: true, height, edges });
    expect(high.bar).toBe(47);
    expect(high.row).toBeGreaterThanOrEqual(high.bar + 56);
    const low = menuPlace({ row: { top: 780, height: 62 }, entries: 4, height, edges });
    expect(low.row + 62).toBeLessThanOrEqual(height - 34);
    const tall = menuPlace({ row: { top: 300, height: 300 }, entries: 6, height, edges });
    expect(tall.menu + 6 * 46 + 12).toBeLessThanOrEqual(height - 34);
  });
});
