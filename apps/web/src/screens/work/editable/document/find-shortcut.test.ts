import { describe, expect, it } from "vitest";
import { findShortcut } from "./find-shortcut.ts";

const press = (key: string, held: Partial<Parameters<typeof findShortcut>[0]>) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...held,
});

describe("the keys of the search", () => {
  it("uses the command key on a Mac and Control elsewhere", () => {
    expect(findShortcut(press("f", { metaKey: true }), "mac")).toBe("find");
    expect(findShortcut(press("f", { ctrlKey: true }), "mac")).toBeNull();
    expect(findShortcut(press("f", { ctrlKey: true }), "other")).toBe("find");
  });

  it("opens replace without taking the Mac key that hides the app", () => {
    expect(findShortcut(press("h", { metaKey: true }), "mac")).toBeNull();
    expect(findShortcut(press("H", { metaKey: true, shiftKey: true }), "mac")).toBe("replace");
    expect(findShortcut(press("h", { ctrlKey: true }), "other")).toBe("replace");
  });
});
