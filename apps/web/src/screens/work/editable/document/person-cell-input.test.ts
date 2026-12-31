import { describe, expect, it } from "vitest";
import { typingFromInput, typingFromKey, typingFromTransfer } from "./person-cell-input.ts";

const key = (value: string, modifiers: { metaKey?: boolean; ctrlKey?: boolean } = {}) =>
  typingFromKey({ key: value, metaKey: modifiers.metaKey ?? false, ctrlKey: modifiers.ctrlKey ?? false });

describe("typing in a person cell", () => {
  it("turns a letter into the start of the person search", () => {
    expect(key("a")).toEqual({ query: "a" });
    expect(key("Á")).toEqual({ query: "Á" });
  });

  it("stops a space or an accent key without starting a search", () => {
    expect(key(" ")).toEqual({ query: "" });
    expect(key("Dead")).toEqual({ query: "" });
  });

  it("lets shortcuts, arrows, deletion and Enter through", () => {
    expect(key("v", { metaKey: true })).toBeNull();
    expect(key("c", { ctrlKey: true })).toBeNull();
    for (const passing of ["ArrowDown", "Backspace", "Delete", "Enter", "Tab", "Escape"]) {
      expect(key(passing)).toBeNull();
    }
  });

  it("stops every insertion the browser would make, keeping its text as the search", () => {
    expect(typingFromInput({ inputType: "insertText", data: "jo" })).toEqual({ query: "jo" });
    expect(typingFromInput({ inputType: "insertReplacementText", data: null })).toEqual({ query: "" });
    expect(typingFromInput({ inputType: "insertFromDrop", data: null })).toEqual({ query: "" });
    expect(typingFromInput({ inputType: "deleteContentBackward", data: null })).toBeNull();
  });

  it("searches for the first line of pasted or dropped text", () => {
    expect(typingFromTransfer("  Ana Lima \nCaio Lemos")).toEqual({ query: "Ana Lima" });
    expect(typingFromTransfer("\n\n Caio")).toEqual({ query: "Caio" });
    expect(typingFromTransfer(undefined)).toEqual({ query: "" });
    expect(typingFromTransfer("a".repeat(300)).query).toHaveLength(100);
  });
});
