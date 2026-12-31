import { describe, expect, it } from "vitest";
import { holdPage, pageHeld } from "./held-page.ts";

describe("a page with something that is not saved", () => {
  it("stays held until every holder lets go", () => {
    const typed = holdPage();
    const recording = holdPage();
    typed();
    typed();
    expect(pageHeld()).toBe(true);
    recording();
    expect(pageHeld()).toBe(false);
  });
});
