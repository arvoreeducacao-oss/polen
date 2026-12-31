import { applyDeckOps } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { northwindDeck } from "./test-deck.ts";
import { slideChange, withSlideTransition } from "./transitions.ts";

function deckWithTransitions() {
  return applyDeckOps(northwindDeck(), [
    { op: "update_slide", index: 2, slide: { transition: "push" } },
    { op: "update_slide", index: 3, slide: { transition: "fade" } },
  ]);
}

describe("slideChange", () => {
  it("plays the transition of the slide that comes in when moving forward", () => {
    expect(slideChange(deckWithTransitions(), 0, 1, false)).toEqual({
      from: 0,
      transition: "push",
      direction: "forward",
    });
    expect(slideChange(deckWithTransitions(), 2, 3, false)).toBeNull();
  });

  it("plays the transition of the slide being left backward when moving back", () => {
    expect(slideChange(deckWithTransitions(), 2, 1, false)).toEqual({
      from: 2,
      transition: "fade",
      direction: "backward",
    });
    expect(slideChange(deckWithTransitions(), 1, 0, false)).toEqual({
      from: 1,
      transition: "push",
      direction: "backward",
    });
  });

  it("does not animate when the person asks for less motion or nothing changes", () => {
    expect(slideChange(deckWithTransitions(), 0, 1, true)).toBeNull();
    expect(slideChange(deckWithTransitions(), 1, 1, false)).toBeNull();
  });
});

describe("withSlideTransition", () => {
  const slide = "<p:sld><p:cSld><p:spTree/></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>";

  it("adds the transition after the color map, where PowerPoint expects it", () => {
    expect(withSlideTransition(slide, "push")).toBe(
      '<p:sld><p:cSld><p:spTree/></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr><p:transition spd="fast"><p:push dir="l"/></p:transition></p:sld>',
    );
    expect(withSlideTransition(slide.replace("</p:sld>", "<p:timing/></p:sld>"), "fade")).toContain(
      '<p:transition spd="fast"><p:fade/></p:transition><p:timing/>',
    );
  });

  it("leaves a slide without a transition, or with one already, as it is", () => {
    expect(withSlideTransition(slide, "none")).toBe(slide);
    const once = withSlideTransition(slide, "wipe");
    expect(withSlideTransition(once, "fade")).toBe(once);
  });
});
