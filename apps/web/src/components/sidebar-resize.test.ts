import { describe, expect, it } from "vitest";
import { sidebarSizeAt } from "@polen/shared";
import { sidebarSizeAfterKey } from "./sidebar-resize.tsx";

describe("sidebarSizeAt", () => {
  it("follows the pointer between the limits", () => {
    expect(sidebarSizeAt(300, 256)).toEqual({ width: 300, collapsed: false });
    expect(sidebarSizeAt(180, 256)).toEqual({ width: 208, collapsed: false });
    expect(sidebarSizeAt(900, 256)).toEqual({ width: 420, collapsed: false });
  });

  it("collapses below the threshold and keeps the last width for when it opens again", () => {
    expect(sidebarSizeAt(100, 320)).toEqual({ width: 320, collapsed: true });
  });
});

describe("sidebarSizeAfterKey", () => {
  it("resizes with the arrows and collapses past the minimum", () => {
    expect(sidebarSizeAfterKey("ArrowRight", { width: 256, collapsed: false })).toEqual({
      width: 272,
      collapsed: false,
    });
    expect(sidebarSizeAfterKey("ArrowLeft", { width: 216, collapsed: false })).toEqual({
      width: 208,
      collapsed: false,
    });
    expect(sidebarSizeAfterKey("ArrowLeft", { width: 208, collapsed: false })).toEqual({ width: 208, collapsed: true });
    expect(sidebarSizeAfterKey("ArrowLeft", { width: 208, collapsed: true })).toBeNull();
    expect(sidebarSizeAfterKey("ArrowRight", { width: 300, collapsed: true })).toEqual({
      width: 300,
      collapsed: false,
    });
  });

  it("toggles with Enter and ignores other keys", () => {
    expect(sidebarSizeAfterKey("Enter", { width: 300, collapsed: false })).toEqual({ width: 300, collapsed: true });
    expect(sidebarSizeAfterKey("a", { width: 300, collapsed: false })).toBeNull();
  });
});
