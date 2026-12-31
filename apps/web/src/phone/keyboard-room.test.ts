import { describe, expect, it } from "vitest";
import { keyboardShown, roomHeight } from "./keyboard-room.ts";

describe("keyboardShown", () => {
  it("needs a field in focus and a real loss of height", () => {
    expect(keyboardShown({ tallest: 844, height: 508, typing: true })).toBe(true);
    expect(keyboardShown({ tallest: 844, height: 508, typing: false })).toBe(false);
    expect(keyboardShown({ tallest: 844, height: 790, typing: true })).toBe(false);
  });
});

describe("roomHeight", () => {
  const open = { tallest: 844, height: 508, typing: true, closing: false };

  it("ends where the keyboard starts while the person writes", () => {
    expect(roomHeight(open)).toBe(508);
  });

  it("takes the whole screen as soon as the field is left, before the keyboard is gone", () => {
    expect(roomHeight({ ...open, typing: false, closing: true })).toBe(844);
  });

  it("stays above the keyboard when the focus goes from one field to another", () => {
    expect(roomHeight({ ...open, closing: true })).toBe(508);
  });
});
