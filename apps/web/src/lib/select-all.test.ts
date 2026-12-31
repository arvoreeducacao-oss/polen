import { describe, expect, it } from "vitest";
import { isSelectAllKey, type KeyPress } from "./select-all.ts";

function press(key: string, modifiers: Partial<KeyPress> = {}): KeyPress {
  return { key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...modifiers };
}

describe("isSelectAllKey", () => {
  it("matches Cmd+A and Ctrl+A, with caps lock on too", () => {
    expect(isSelectAllKey(press("a", { metaKey: true }))).toBe(true);
    expect(isSelectAllKey(press("a", { ctrlKey: true }))).toBe(true);
    expect(isSelectAllKey(press("A", { metaKey: true }))).toBe(true);
  });

  it("leaves other shortcuts and plain typing alone", () => {
    expect(isSelectAllKey(press("a"))).toBe(false);
    expect(isSelectAllKey(press("a", { metaKey: true, shiftKey: true }))).toBe(false);
    expect(isSelectAllKey(press("a", { ctrlKey: true, altKey: true }))).toBe(false);
    expect(isSelectAllKey(press("c", { metaKey: true }))).toBe(false);
  });
});
