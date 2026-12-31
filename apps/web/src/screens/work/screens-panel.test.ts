import { describe, expect, it } from "vitest";
import type { ScreensPart } from "@polen/shared";
import { withScreens, withoutScreens } from "./screens-panel.tsx";

const part: ScreensPart = {
  type: "screens",
  itemId: "prop_home",
  proposal: "calmer-home",
  title: "A calmer home",
  file: "Student app",
  screen: "home",
  version: 3,
};

describe("the Screens panel address", () => {
  it("opens a proposal on the screen just drawn, in place of an open artifact", () => {
    const next = withScreens(new URLSearchParams("artifact=art_plan&v=2&changes=1&tab=chat"), part);
    expect(Object.fromEntries(next)).toEqual({
      tab: "chat",
      screens: "prop_home",
      proposal: "calmer-home",
      screen: "home/v3",
    });
  });

  it("leaves the screen out when the write named none, and closes cleanly", () => {
    const opened = withScreens(new URLSearchParams(), { ...part, screen: null, version: null });
    expect(Object.fromEntries(opened)).toEqual({ screens: "prop_home", proposal: "calmer-home" });
    expect(withoutScreens(opened).toString()).toBe("");
  });
});
