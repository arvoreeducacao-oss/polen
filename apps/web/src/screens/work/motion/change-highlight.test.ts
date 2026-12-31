import { afterEach, describe, expect, it } from "vitest";
import {
  changeFadeMs,
  changeHoldMs,
  changePhaseAt,
  forgetPolenChange,
  polenChangeFor,
  notePolenChange,
} from "./change-highlight.ts";

afterEach(() => forgetPolenChange("art_plan"));

describe("changePhaseAt", () => {
  const change = { version: 4, at: 1_000 };

  it("holds the highlight, then fades it, then drops it", () => {
    expect(changePhaseAt(change, 4, 1_000)).toBe("on");
    expect(changePhaseAt(change, 4, 1_000 + changeHoldMs - 1)).toBe("on");
    expect(changePhaseAt(change, 4, 1_000 + changeHoldMs)).toBe("fading");
    expect(changePhaseAt(change, 4, 1_000 + changeHoldMs + changeFadeMs)).toBeNull();
  });

  it("only marks the version Pólen made", () => {
    expect(changePhaseAt(change, 3, 1_000)).toBeNull();
    expect(changePhaseAt(null, 4, 1_000)).toBeNull();
  });
});

describe("notePolenChange", () => {
  it("keeps the latest change of each artifact", () => {
    notePolenChange("art_plan", 2, 10);
    notePolenChange("art_plan", 3, 20);
    expect(polenChangeFor("art_plan")).toEqual({ version: 3, at: 20 });
    forgetPolenChange("art_plan");
    expect(polenChangeFor("art_plan")).toBeNull();
  });
});
