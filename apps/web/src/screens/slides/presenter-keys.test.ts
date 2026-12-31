import { describe, expect, it } from "vitest";
import { presenterKeyAction } from "./presenter-keys.ts";

describe("presenterKeyAction", () => {
  it("moves forward and back with the usual keys", () => {
    for (const key of ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n"]) {
      expect(presenterKeyAction(key, "").action).toEqual({ type: "next" });
    }
    for (const key of ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"]) {
      expect(presenterKeyAction(key, "").action).toEqual({ type: "previous" });
    }
    expect(presenterKeyAction("Home", "").action).toEqual({ type: "first" });
    expect(presenterKeyAction("End", "").action).toEqual({ type: "last" });
  });

  it("jumps to a slide typed as a number and Enter", () => {
    const first = presenterKeyAction("1", "");
    const second = presenterKeyAction("2", first.typed);
    expect(second).toEqual({ action: null, typed: "12" });
    expect(presenterKeyAction("Enter", second.typed)).toEqual({ action: { type: "goto", index: 11 }, typed: "" });
  });

  it("toggles the presenter view, the grid and the dark screen, and exits", () => {
    expect(presenterKeyAction("p", "").action).toEqual({ type: "presenter" });
    expect(presenterKeyAction("G", "").action).toEqual({ type: "grid" });
    expect(presenterKeyAction("b", "").action).toEqual({ type: "blank" });
    expect(presenterKeyAction("Escape", "4").action).toEqual({ type: "escape" });
    expect(presenterKeyAction("x", "4")).toEqual({ action: null, typed: "4" });
  });
});
