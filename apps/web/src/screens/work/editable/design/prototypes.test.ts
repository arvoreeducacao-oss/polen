import { Design } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { activePrototype, flowOfFrame, prototypeChoices, prototypeStart, type PrototypeChoice } from "./prototypes.ts";

type FrameSeed = { section?: string; to?: string; html?: string; width?: number; y?: number };

function frame(id: string, { section, to, html, width = 390, y = 0 }: FrameSeed = {}) {
  const body = html ?? (to ? `<a data-link="${to}">Go</a>` : "<h1>Hi</h1>");
  return {
    id,
    name: `Frame ${id}`,
    device: "custom",
    x: 0,
    y,
    width,
    height: 844,
    section: section ?? null,
    html: body,
  };
}

function designOf(frames: ReturnType<typeof frame>[], start: string | null = null) {
  return Design.parse({
    schemaVersion: 2,
    css: "",
    start,
    sections: [
      { id: "s_today", name: "Today" },
      { id: "s_signin", name: "Sign in" },
      { id: "s_menu", name: "Menu" },
    ],
    prototypes: [{ id: "drivepage1", name: "Working menu" }],
    frames,
  });
}

const summary = (choices: PrototypeChoice[]) =>
  choices.map((choice) => [choice.name, choice.kind === "flow" ? choice.detail : "page"]);

const design = designOf(
  [
    frame("f_today", { section: "s_today" }),
    frame("f_signin", { section: "s_signin", to: "f_sent", y: 1000 }),
    frame("f_sent", { section: "s_signin", y: 1000 }),
    frame("f_deskin", { section: "s_signin", to: "f_deskout", width: 1366, y: 1000 }),
    frame("f_deskout", { section: "s_signin", to: "f_deskin", width: 1366, y: 1000 }),
    frame("f_menu", { section: "s_menu", html: '<input class="t" type="checkbox">', y: 500 }),
    frame("f_loose", { to: "f_menu", y: 3000 }),
  ],
  "f_signin",
);
const choices = prototypeChoices(design);

describe("prototype list", () => {
  it("gives every flow its own line, from the top of the canvas down, and then the linked pages", () => {
    expect(summary(choices)).toEqual([
      ["Menu", null],
      ["Sign in", { device: "phone" }],
      ["Sign in", { device: "desktop" }],
      ["Frame f_loose", null],
      ["Working menu", "page"],
    ]);
  });

  it("names the first screen when two flows of a section are for the same device", () => {
    const twins = designOf([
      frame("f_one1", { section: "s_menu", to: "f_two2" }),
      frame("f_two2", { section: "s_menu" }),
      frame("f_three", { section: "s_menu", to: "f_four" }),
      frame("f_four", { section: "s_menu" }),
    ]);
    expect(summary(prototypeChoices(twins)).slice(0, 2)).toEqual([
      ["Menu", { frame: "Frame f_one1" }],
      ["Menu", { frame: "Frame f_three" }],
    ]);
  });

  it("does not take a drawn form or a still screen for a prototype", () => {
    const still = designOf([
      frame("f_form", { section: "s_menu", html: '<input type="text"><select></select>' }),
      frame("f_still", { section: "s_signin" }),
    ]);
    expect(summary(prototypeChoices(still))).toEqual([["Working menu", "page"]]);
  });

  it("leaves the still screens of a section out of its flow", () => {
    const mixed = designOf([
      frame("f_open", { section: "s_menu", to: "f_done" }),
      frame("f_done", { section: "s_menu" }),
      frame("f_still", { section: "s_menu" }),
    ]);
    const [flow] = prototypeChoices(mixed);
    expect(flow?.kind === "flow" && [...flow.frames]).toEqual(["f_open", "f_done"]);
  });

  it("keeps every screen of the section when the design has nothing to click", () => {
    const still = designOf([frame("f_one1", { section: "s_menu" }), frame("f_two2", { section: "s_menu" })], "f_two2");
    const [flow] = prototypeChoices(still);
    expect(flow?.kind === "flow" && [...flow.frames]).toEqual(["f_one1", "f_two2"]);
  });

  it("starts on the selected frame only when it belongs to the active flow", () => {
    const [menu, phone, desktop] = choices as [PrototypeChoice, PrototypeChoice, PrototypeChoice];
    expect(prototypeStart(phone, "f_sent")).toBe("f_sent");
    expect(prototypeStart(phone, "f_deskin")).toBe("f_signin");
    expect(prototypeStart(desktop, null)).toBe("f_deskin");
    expect(prototypeStart(menu, null)).toBe("f_menu");
    expect(flowOfFrame(choices, "f_deskout")).toBe(desktop);
    expect(flowOfFrame(choices, "f_today")).toBeNull();
  });

  it("keeps the chosen prototype and falls back to the flow of the start frame", () => {
    expect(activePrototype(choices, "drivepage1", design.start)?.id).toBe("drivepage1");
    expect(activePrototype(choices, "gone", design.start)?.id).toBe("f_signin");
    expect(activePrototype([], null, null)).toBeNull();
  });
});
