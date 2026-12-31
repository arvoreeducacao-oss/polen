import { Design } from "@polen/shared";
import { describe, expect, it } from "vitest";
import {
  playBack,
  playCurrent,
  playDevice,
  playFit,
  playFollow,
  playScreen,
  playStart,
  playStep,
  playUnder,
} from "./play.ts";
import {
  elementKind,
  elementOnScreen,
  elementTarget,
  elementSizePlace,
  elementToolbarPlace,
  frameOnScreen,
  layerPadding,
  linkPath,
  linkTarget,
} from "./selection.ts";

const design = Design.parse({
  schemaVersion: 1,
  css: "",
  start: "f_account",
  frames: [
    { id: "f_welcome", name: "Welcome", device: "phone", x: 0, y: 0, width: 375, height: 812, html: "" },
    { id: "f_account", name: "Create account", device: "phone", x: 455, y: 0, width: 375, height: 812, html: "" },
    { id: "f_landing", name: "Landing", device: "desktop", x: 0, y: 1000, width: 1440, height: 900, html: "" },
  ],
});

describe("element selection", () => {
  it("names the kind of element from its tag", () => {
    expect(elementKind("h2")).toBe("heading");
    expect(elementKind("p")).toBe("text");
    expect(elementKind("button")).toBe("button");
    expect(elementKind("a")).toBe("button");
    expect(elementKind("img")).toBe("image");
    expect(elementKind("svg")).toBe("drawing");
    expect(elementKind("input")).toBe("field");
    expect(elementKind("ul")).toBe("list");
    expect(elementKind("section")).toBe("block");
  });

  it("tells the AI the frame, the element and its text", () => {
    expect(elementTarget("f_account", { selector: "button.cta", label: "Create account" })).toBe(
      'f_account button.cta "Create account"',
    );
    expect(elementTarget("f_account", { selector: "svg", label: "  " })).toBe("f_account svg");
  });

  it("places a selected element on screen with the canvas zoom and keeps its toolbar inside the canvas", () => {
    const view = { x: 20, y: 40, zoom: 0.5 };
    const rect = elementOnScreen(view, design.frames[1]!, { x: 24, y: 700, w: 327, h: 54 });
    expect(rect).toEqual({ x: 259.5, y: 390, width: 163.5, height: 27 });
    expect(frameOnScreen(view, design.frames[1]!)).toEqual({ x: 247.5, y: 40, width: 187.5, height: 406 });
    const toolbar = { width: 400, height: 38 };
    expect(elementToolbarPlace(rect, { width: 560, height: 800 }, toolbar)).toEqual({ left: 150, top: 427 });
    expect(elementToolbarPlace(rect, { width: 560, height: 440 }, toolbar)).toEqual({ left: 150, top: 342 });
    expect(elementToolbarPlace({ x: 0, y: 0, width: 10, height: 10 }, { width: 300, height: 40 }, toolbar)).toEqual({
      left: 10,
      top: 10,
    });
  });

  it("puts the size of a selected piece above it, or below it when its toolbar has to go above", () => {
    const rect = { x: 100, y: 200, width: 148, height: 40 };
    expect(elementSizePlace(rect, { width: 800, height: 800 })).toEqual({ left: 174, top: 178 });
    expect(elementSizePlace(rect, { width: 800, height: 270 })).toEqual({ left: 174, top: 244 });
    expect(elementSizePlace({ ...rect, y: 6 }, { width: 800, height: 800 })).toEqual({ left: 174, top: 50 });
  });

  it("draws a link to the frame on the right, back to one on the left, or down and up to a frame on another row, and finds its target", () => {
    const from = { x: 100, y: 100, width: 50, height: 20 };
    expect(linkPath(from, { x: 300, y: 50, width: 100, height: 200 })).toBe("M 150 110 C 225 110, 225 150, 300 150");
    expect(linkPath(from, { x: -200, y: 50, width: 100, height: 200 })).toBe("M 100 110 C 0 110, 0 150, -100 150");
    expect(linkPath(from, { x: 0, y: 400, width: 100, height: 200 })).toBe("M 125 120 C 125 260, 50 260, 50 400");
    expect(linkPath(from, { x: 0, y: -400, width: 100, height: 200 })).toBe("M 125 100 C 125 -50, 50 -50, 50 -200");
    expect(linkTarget(design, "f_landing")?.name).toBe("Landing");
    expect(linkTarget(design, "f_gone")).toBeNull();
    expect(linkTarget(design, null)).toBeNull();
    expect(layerPadding({ depth: 0 })).toBe(8);
    expect(layerPadding({ depth: 20 })).toBe(104);
  });
});

describe("playing a prototype", () => {
  it("starts on the selected frame, then on the start frame, then on the first", () => {
    expect(playStart(design, "f_landing")).toBe("f_landing");
    expect(playStart(design, null)).toBe("f_account");
    expect(playStart({ ...design, start: null }, "f_gone")).toBe("f_welcome");
  });

  it("follows links to frames that exist, goes back along the trail and never leaves the first frame", () => {
    let state = { trail: ["f_welcome"] };
    state = playFollow(design, state, "f_account");
    state = playFollow(design, state, "f_gone");
    state = playFollow(design, state, null);
    expect(state.trail).toEqual(["f_welcome", "f_account"]);
    expect(playFollow(design, state, "f_account")).toBe(state);
    expect(playCurrent(design, state)?.name).toBe("Create account");
    state = playBack(state);
    expect(playCurrent(design, state)?.name).toBe("Welcome");
    expect(playBack(state)).toBe(state);
    expect(playCurrent(design, { trail: ["f_gone"] })?.id).toBe("f_welcome");
  });

  it("fits a frame in the player, never above its real size", () => {
    expect(playFit({ width: 375, height: 812 }, { width: 760, height: 700 })).toEqual({ width: 294, height: 636 });
    expect(playFit({ width: 375, height: 812 }, { width: 2000, height: 2000 })).toEqual({ width: 375, height: 812 });
  });
});

describe("the previous and next buttons of the player", () => {
  const order = ["f_welcome", "f_account", "f_landing"];

  it("step through the screens in order and stop at the ends", () => {
    const second = playStep({ trail: ["f_welcome"] }, order, 1);
    expect(second).toEqual({ trail: ["f_welcome", "f_account"] });
    expect(playStep({ trail: ["f_landing"] }, order, 1)).toEqual({ trail: ["f_landing"] });
    expect(playStep({ trail: ["f_welcome"] }, order, -1)).toEqual({ trail: ["f_welcome"] });
  });

  it("go back to where the person came from, and to the screen before when there is no way back", () => {
    expect(playStep({ trail: ["f_landing", "f_welcome"] }, order, -1)).toEqual({ trail: ["f_landing"] });
    expect(playStep({ trail: ["f_account"] }, order, -1)).toEqual({ trail: ["f_welcome"] });
  });

  it("stay where they are on a screen that is not in the order", () => {
    expect(playStep({ trail: ["f_other"] }, order, -1)).toEqual({ trail: ["f_other"] });
    expect(playStep({ trail: ["f_other"] }, order, 1)).toEqual({ trail: ["f_other"] });
  });
});

describe("the screen a prototype plays in", () => {
  it("is as tall as the device, so a longer frame scrolls inside it", () => {
    expect(playScreen({ width: 375, height: 1330 })).toEqual({ width: 375, height: 812 });
    expect(playScreen({ width: 834, height: 2400 })).toEqual({ width: 834, height: 1194 });
    expect(playScreen({ width: 1440, height: 3200 })).toEqual({ width: 1440, height: 900 });
    expect(playScreen({ width: 375, height: 500 })).toEqual({ width: 375, height: 500 });
  });

  it("looks like the device a tall custom frame is as wide as", () => {
    expect(playDevice({ device: "custom", width: 375, height: 1330 })).toBe("phone");
    expect(playDevice({ device: "custom", width: 375, height: 300 })).toBe("custom");
    expect(playDevice({ device: "phone", width: 375, height: 812 })).toBe("phone");
  });
});

describe("the screens under the one that plays", () => {
  const frame = (id: string, links: string[], size = { width: 375, height: 812 }) => ({
    id,
    name: id,
    device: "custom" as const,
    x: 0,
    y: 0,
    ...size,
    html: links.map((link) => `<a data-link="${link}">Go</a>`).join(""),
  });
  const linked = Design.parse({
    schemaVersion: 1,
    css: "",
    start: null,
    frames: [
      frame("f_home", ["f_menu"], { width: 375, height: 1330 }),
      frame("f_menu", ["f_language", "f_home"]),
      frame("f_language", []),
      frame("f_wide", ["f_menu"], { width: 1440, height: 900 }),
    ],
  });

  it("are the ones whose links led to it, nearest first", () => {
    expect(playUnder(linked, { trail: ["f_home", "f_menu", "f_language"] })).toEqual([1, 0]);
    expect(playUnder(linked, { trail: ["f_home"] })).toEqual([]);
  });

  it("leave out a screen the person stepped from and one of another size", () => {
    expect(playUnder(linked, { trail: ["f_language", "f_menu"] })).toEqual([]);
    expect(playUnder(linked, { trail: ["f_wide", "f_menu"] })).toEqual([]);
  });

  it("come back when a link leads to where the person came from", () => {
    expect(playFollow(linked, { trail: ["f_home", "f_menu"] }, "f_home")).toEqual({ trail: ["f_home"] });
  });
});
