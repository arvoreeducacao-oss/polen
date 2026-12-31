import { describe, expect, it } from "vitest";
import { nextEnabledIndex, typeaheadIndex } from "./select-keys.ts";

describe("nextEnabledIndex", () => {
  const enabled = [true, false, true, true];

  it("skips disabled options in both directions", () => {
    expect(nextEnabledIndex(enabled, 0, 1)).toBe(2);
    expect(nextEnabledIndex(enabled, 2, -1)).toBe(0);
  });

  it("stays on the edge instead of wrapping", () => {
    expect(nextEnabledIndex(enabled, 3, 1)).toBe(3);
    expect(nextEnabledIndex(enabled, 0, -1)).toBe(0);
  });

  it("finds the first and last enabled option from outside the list", () => {
    expect(nextEnabledIndex([false, true, true], -1, 1)).toBe(1);
    expect(nextEnabledIndex([true, true, false], 3, -1)).toBe(1);
    expect(nextEnabledIndex([], -1, 1)).toBe(-1);
  });
});

describe("typeaheadIndex", () => {
  const labels = ["Anthropic", "OpenAI", "OpenRouter", "Google", "Mistral"];
  const enabled = labels.map(() => true);

  it("jumps to the next option starting with the typed letter", () => {
    expect(typeaheadIndex(labels, enabled, "o", 0)).toBe(1);
    expect(typeaheadIndex(labels, enabled, "o", 1)).toBe(2);
    expect(typeaheadIndex(labels, enabled, "o", 2)).toBe(1);
  });

  it("matches a typed prefix and keeps the current match while typing", () => {
    expect(typeaheadIndex(labels, enabled, "openr", 1)).toBe(2);
    expect(typeaheadIndex(labels, enabled, "op", 1)).toBe(1);
  });

  it("cycles when the same letter is repeated and skips disabled options", () => {
    expect(typeaheadIndex(labels, enabled, "oo", 1)).toBe(2);
    expect(typeaheadIndex(labels, [true, false, true, true, true], "o", 0)).toBe(2);
    expect(typeaheadIndex(labels, enabled, "z", 0)).toBe(-1);
  });
});
