import { describe, expect, it } from "vitest";
import { recentRows } from "./recent-rows.ts";

describe("recentRows", () => {
  it("fills the room that the other groups leave", () => {
    expect(recentRows({ room: 740, groups: 2, rows: 4 })).toBe(11);
    expect(recentRows({ room: 740, groups: 4, rows: 12 })).toBe(2);
  });

  it("never leaves the group without a chat to touch", () => {
    expect(recentRows({ room: 0, groups: 4, rows: 12 })).toBe(2);
  });
});
