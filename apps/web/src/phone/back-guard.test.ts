import { describe, expect, it } from "vitest";
import { closeTopLayer, hasPageBehind, holdLayer, isFirstEntry, layerIsOpen, onLayerOpened } from "./back-guard.tsx";

describe("the layers over a phone screen", () => {
  it("closes the one on top and leaves the rest", () => {
    const closed: string[] = [];
    const releaseSheet = holdLayer(() => closed.push("sheet"));
    const releaseMenu = holdLayer(() => closed.push("menu"));
    expect(closeTopLayer()).toBe(true);
    expect(closed).toEqual(["menu"]);
    releaseMenu();
    expect(closeTopLayer()).toBe(true);
    expect(closed).toEqual(["menu", "sheet"]);
    releaseSheet();
    expect(layerIsOpen()).toBe(false);
    expect(closeTopLayer()).toBe(false);
  });

  it("tells when a layer opens, so the first page of the app has somewhere to go back to", () => {
    let opened = 0;
    const stop = onLayerOpened(() => (opened += 1));
    holdLayer(() => undefined)();
    stop();
    holdLayer(() => undefined)();
    expect(opened).toBe(1);
    expect(isFirstEntry({ idx: 0, key: "default" })).toBe(true);
    expect(isFirstEntry({ idx: 3 })).toBe(false);
    expect(isFirstEntry(null)).toBe(false);
  });

  it("does not count the first page, repeated under an open layer, as a page to go back to", () => {
    expect(hasPageBehind({ idx: 2, usr: null })).toBe(true);
    expect(hasPageBehind({ idx: 0, usr: null })).toBe(false);
    expect(hasPageBehind({ idx: 1, usr: { repeatedPage: true } })).toBe(false);
    expect(hasPageBehind(null)).toBe(false);
  });
});
