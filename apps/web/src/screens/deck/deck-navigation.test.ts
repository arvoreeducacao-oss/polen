import { HtmlDeck } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { jumpPosition, nextPosition, previousPosition, slideSteps, startPosition } from "./deck-navigation.ts";

const deck = HtmlDeck.parse({
  schemaVersion: 1,
  slides: [
    { id: "s_cover1", html: "<h1>Northwind Q3</h1>" },
    {
      id: "s_plays1",
      html: '<div data-step="1">Expand</div><div data-step="2">Win back</div>',
      transition: "push",
    },
    { id: "s_close1", html: "<h1>Thank you</h1>", transition: "fade" },
  ],
});

describe("deck navigation", () => {
  it("starts on the slide being edited, before its first build", () => {
    expect(startPosition(deck, "s_plays1")).toEqual({ index: 1, step: 0, play: true, transition: null });
    expect(startPosition(deck, "s_missing")).toMatchObject({ index: 0, step: 0 });
    expect(slideSteps(deck, 1)).toBe(2);
    expect(slideSteps(deck, 9)).toBe(0);
  });

  it("plays every build before moving to the next slide, with the next slide's transition", () => {
    expect(nextPosition(deck, { index: 0, step: 0 }, false)).toEqual({
      index: 1,
      step: 0,
      play: true,
      transition: { name: "push", direction: "forward" },
    });
    expect(nextPosition(deck, { index: 1, step: 0 }, false)).toEqual({
      index: 1,
      step: 1,
      play: true,
      transition: null,
    });
    expect(nextPosition(deck, { index: 1, step: 2 }, false)).toEqual({
      index: 2,
      step: 0,
      play: true,
      transition: { name: "fade", direction: "forward" },
    });
    expect(nextPosition(deck, { index: 2, step: 0 }, false)).toBeNull();
  });

  it("goes back a build without animation, then to the previous slide in its final state", () => {
    expect(previousPosition(deck, { index: 1, step: 2 }, false)).toEqual({
      index: 1,
      step: 1,
      play: false,
      transition: null,
    });
    expect(previousPosition(deck, { index: 2, step: 0 }, false)).toEqual({
      index: 1,
      step: 2,
      play: true,
      transition: { name: "fade", direction: "backward" },
    });
    expect(previousPosition(deck, { index: 0, step: 0 }, false)).toBeNull();
  });

  it("drops transitions when the device asks for reduced motion and clamps jumps", () => {
    expect(nextPosition(deck, { index: 0, step: 0 }, true)?.transition).toBeNull();
    expect(jumpPosition(deck, { index: 0, step: 0 }, 7, false)).toEqual({
      index: 2,
      step: 0,
      play: true,
      transition: { name: "fade", direction: "forward" },
    });
  });
});
