import { describe, expect, it } from "vitest";
import { typedInputs, typingMark } from "./typed-change.ts";

const backspace = { kind: "key", key: "Backspace" };

describe("typedInputs", () => {
  it("sends only what was added", () => {
    expect(typedInputs(`${typingMark}Dan`, `${typingMark}Dana`)).toEqual([{ kind: "text", text: "a" }]);
    expect(typedInputs("same", "same")).toEqual([]);
  });

  it("erases first when the keyboard corrects a word", () => {
    expect(typedInputs(`${typingMark}teh`, `${typingMark}the `)).toEqual([
      backspace,
      backspace,
      { kind: "text", text: "he " },
    ]);
  });

  it("erases on the page when nothing typed here is left", () => {
    expect(typedInputs(typingMark, "")).toEqual([backspace]);
  });

  it("splits a long paste", () => {
    const inputs = typedInputs("", "a".repeat(4500));
    expect(inputs.map((input) => (input.kind === "text" ? input.text.length : 0))).toEqual([2000, 2000, 500]);
  });
});
