import { describe, expect, it } from "vitest";
import { emphasisParts } from "./emphasis.ts";

describe("emphasisParts", () => {
  it("marks the text between double asterisks as strong", () => {
    expect(emphasisParts("Go to **Settings** › **Privacy**.")).toEqual([
      { text: "Go to ", strong: false },
      { text: "Settings", strong: true },
      { text: " › ", strong: false },
      { text: "Privacy", strong: true },
      { text: ".", strong: false },
    ]);
  });

  it("keeps plain text as one part", () => {
    expect(emphasisParts("A .zip arrives:")).toEqual([{ text: "A .zip arrives:", strong: false }]);
  });
});
