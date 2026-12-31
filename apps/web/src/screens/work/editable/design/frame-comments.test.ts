import { describe, expect, it } from "vitest";
import {
  cardAnchor,
  cardGrown,
  cardMaxHeight,
  cardPosition,
  elementAtSpot,
  pinAuthorOf,
  pinSize,
  sameFrameNames,
  spotOnFrame,
  worldOfSpot,
} from "./frame-comments.tsx";

const frame = { x: 100, y: 40, width: 390, height: 844 };

describe("frame comments", () => {
  it("turn a point of the canvas into a spot of the frame and back", () => {
    const spot = spotOnFrame(frame, { x: 197.5, y: 462 });
    expect(spot).toEqual({ x: 0.25, y: 0.5 });
    expect(spot && worldOfSpot(frame, spot)).toEqual({ x: 197.5, y: 462 });
  });

  it("refuse a point outside the frame", () => {
    expect(spotOnFrame(frame, { x: 99, y: 100 })).toBeNull();
    expect(spotOnFrame(frame, { x: 200, y: 885 })).toBeNull();
    expect(spotOnFrame({ ...frame, width: 0 }, { x: 100, y: 100 })).toBeNull();
  });

  it("follow a moved frame with the same spot", () => {
    expect(worldOfSpot({ ...frame, x: 600, y: 0 }, { x: 0.5, y: 0.25 })).toEqual({ x: 795, y: 211 });
  });

  it("tell when the frame names changed", () => {
    const names = new Map([["f_k3m9q2", "Sign in"]]);
    expect(sameFrameNames(null, names)).toBe(false);
    expect(sameFrameNames(new Map(names), names)).toBe(true);
    expect(sameFrameNames(names, new Map([["f_k3m9q2", "Sign up"]]))).toBe(false);
    expect(sameFrameNames(names, new Map([...names, ["f_p8w2zz", "Home"]]))).toBe(false);
  });
});

describe("the comment card beside its pin", () => {
  const viewport = { width: 1000, height: 700 };
  const place = (pin: { x: number; y: number }, height: number, canvas = viewport) =>
    cardPosition(pin, canvas, cardAnchor(pin, canvas, height));

  it("opens to the right of the pin, level with its top", () => {
    expect(place({ x: 300, y: 200 }, 240)).toEqual({ left: 336, top: 172 });
  });

  it("moves up as far as a long thread needs, so its reply box is on the canvas", () => {
    const pin = { x: 300, y: 600 };
    expect(cardMaxHeight(viewport)).toBe(628);
    expect(place(pin, 400).top + 400).toBe(700 - 36);
    expect(place(pin, 5000)).toEqual({ left: 336, top: 36 });
  });

  it("travels with the pin while the canvas moves, even off the canvas", () => {
    const anchor = cardAnchor({ x: 300, y: 600 }, viewport, 5000);
    expect(cardPosition({ x: 340, y: 480 }, viewport, anchor)).toEqual({ left: 376, top: -84 });
    expect(cardPosition({ x: 300, y: 900 }, viewport, anchor)).toEqual({ left: 336, top: 336 });
    expect(cardPosition({ x: -200, y: 600 }, viewport, anchor)).toEqual({ left: -164, top: 36 });
  });

  it("changes sides when the right of the pin has no room", () => {
    const anchor = cardAnchor({ x: 300, y: 200 }, viewport, 240);
    expect(cardPosition({ x: 700, y: 200 }, viewport, anchor).left).toBe(736);
    expect(cardPosition({ x: 701, y: 200 }, viewport, anchor).left).toBe(437);
  });

  it("never covers the pin, on either side", () => {
    for (const spot of [
      { x: 300, y: 200 },
      { x: 900, y: 200 },
    ]) {
      const { left } = place(spot, 400);
      expect(left >= spot.x + pinSize || left + 256 <= spot.x).toBe(true);
    }
  });

  it("makes room upwards when the thread grows, and stops at the top", () => {
    const pin = { x: 300, y: 400 };
    const anchor = cardAnchor(pin, viewport, 200);
    expect(cardGrown(anchor, pin, viewport, 220)).toBe(anchor);
    expect(cardPosition(pin, viewport, cardGrown(anchor, pin, viewport, 400)).top + 400).toBe(700 - 36);
    expect(cardPosition(pin, viewport, cardGrown(anchor, pin, viewport, 5000)).top).toBe(36);
  });

  it("does not pull back a card that the person moved past the top", () => {
    const anchor = cardAnchor({ x: 300, y: 600 }, viewport, 5000);
    expect(cardGrown(anchor, { x: 300, y: 300 }, viewport, 5000)).toBe(anchor);
  });

  it("goes below or above the pin when neither side has room", () => {
    const narrow = { width: 400, height: 700 };
    expect(place({ x: 150, y: 200 }, 300, narrow)).toEqual({ left: 136, top: 208 });
    const above = place({ x: 150, y: 600 }, 300, narrow);
    expect(above).toEqual({ left: 136, top: 264 });
    expect(above.top + 300).toBeLessThanOrEqual(600 - pinSize);
  });

  it("keeps a usable height on a short canvas", () => {
    expect(cardMaxHeight({ width: 1000, height: 300 })).toBe(284);
    expect(cardMaxHeight({ width: 1000, height: 120 })).toBe(160);
  });
});

describe("elementAtSpot", () => {
  const shown = { id: "f_k3m9q2", width: 400, height: 800 };
  const piece = { path: "0.2", selector: "button.primary", label: "Sign up", html: "<button>Sign up</button>" };
  const probed = { frameId: "f_k3m9q2", rect: { x: 40, y: 600, w: 320, h: 48 }, piece };

  it("keeps the piece under the clicked spot", () => {
    expect(elementAtSpot(shown, { x: 0.5, y: 0.78 }, probed)).toEqual(piece);
  });

  it("leaves the piece out when the spot is outside it, on another frame, or nothing was probed", () => {
    expect(elementAtSpot(shown, { x: 0.5, y: 0.2 }, probed)).toBeUndefined();
    expect(elementAtSpot({ ...shown, id: "f_p8w2zz" }, { x: 0.5, y: 0.78 }, probed)).toBeUndefined();
    expect(elementAtSpot(shown, { x: 0.5, y: 0.78 }, null)).toBeUndefined();
    expect(elementAtSpot(shown, { x: 0.5, y: 0.78 }, { ...probed, piece: null })).toBeUndefined();
  });

  it("drops a piece the comment could not store", () => {
    expect(elementAtSpot(shown, { x: 0.5, y: 0.78 }, { ...probed, piece: { ...piece, path: "" } })).toBeUndefined();
  });
});

describe("pinAuthorOf", () => {
  it("shows the author's photo and name", () => {
    expect(
      pinAuthorOf({
        author: { id: "p_grace01", name: "Grace Hopper", email: "grace@northwind.example", picture: "https://x/g.png" },
      }),
    ).toEqual({ seed: "p_grace01", name: "Grace Hopper", picture: "https://x/g.png" });
  });

  it("shows the brand for a comment the AI wrote, whoever asked for it", () => {
    expect(
      pinAuthorOf({
        author: { id: "p_grace01", name: "Grace Hopper", email: "grace@northwind.example" },
        madeBy: "ai",
      }),
    ).toEqual({ seed: null, name: "Pólen", picture: null, ai: true });
  });

  it("falls back to the e-mail, then to an imported author", () => {
    expect(pinAuthorOf({ author: { id: "p_ada0001", name: null, email: "ada@northwind.example" } })).toEqual({
      seed: "p_ada0001",
      name: "ada@northwind.example",
      picture: null,
    });
    expect(pinAuthorOf({ author: null, legacyAuthor: "Lin" })).toEqual({ seed: null, name: "Lin", picture: null });
  });
});
