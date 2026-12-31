import { describe, expect, it } from "vitest";
import { sidebarWidthLimits } from "@polen/shared";
import { parseSidebarHint } from "./sidebar-hint.ts";

describe("the sidebar size remembered for the first paint", () => {
  it("reads a stored size and keeps the width inside the limits", () => {
    expect(parseSidebarHint(JSON.stringify({ width: 300, collapsed: true }))).toEqual({ width: 300, collapsed: true });
    expect(parseSidebarHint(JSON.stringify({ width: 9000, collapsed: false }))).toEqual({
      width: sidebarWidthLimits.max,
      collapsed: false,
    });
  });

  it("ignores what is missing or broken", () => {
    expect(parseSidebarHint(null)).toBeNull();
    expect(parseSidebarHint("{")).toBeNull();
    expect(parseSidebarHint(JSON.stringify({ width: "wide", collapsed: true }))).toBeNull();
    expect(parseSidebarHint(JSON.stringify({ width: 300 }))).toBeNull();
  });
});
