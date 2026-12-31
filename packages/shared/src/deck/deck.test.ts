import { describe, expect, it } from "vitest";
import {
  HtmlDeck,
  blankHtmlDeck,
  htmlDeckFileIds,
  htmlDeckFontsUsed,
  htmlDeckSearchText,
  htmlDeckSlideCss,
  htmlDeckSlideSteps,
  renameHtmlDeckFiles,
} from "./deck.ts";
import { deckSpec, newHtmlDeckSlideId } from "../editable/deck.ts";
import { HtmlDeckFrameEvent, HtmlDeckFrameSize, htmlDeckFrameSlideSize } from "./frame.ts";

const deck = {
  schemaVersion: 1,
  css: ".cover{background:url(moss-file:file_0123456789abcdef) center/cover}",
  slides: [
    { id: "s_cover1", html: '<section class="cover"><h1>Northwind Q3</h1></section>' },
    {
      id: "s_plays1",
      html: '<div data-step="1">Expand</div><div data-step=\'2\'>Win back</div><img src="moss-file:file_fedcba9876543210" alt="">',
      notes: "One click per play.",
      transition: "push",
    },
  ],
};

describe("HtmlDeck", () => {
  it("keeps the theme, the slides and their defaults", () => {
    const parsed = HtmlDeck.parse(deck);
    expect(parsed.slides[0]).toMatchObject({ notes: "", transition: "none" });
    expect(parsed.slides[1]?.transition).toBe("push");
  });

  it("refuses two slides with one id, an unknown transition and an empty deck", () => {
    expect(HtmlDeck.safeParse({ ...deck, slides: [deck.slides[0], deck.slides[0]] }).success).toBe(false);
    expect(HtmlDeck.safeParse({ ...deck, slides: [{ ...deck.slides[0], transition: "spin" }] }).success).toBe(false);
    expect(HtmlDeck.safeParse({ ...deck, slides: [] }).success).toBe(false);
  });
});

describe("htmlDeckSlideCss", () => {
  it("keeps every slide the whole canvas whatever box the theme gives it", () => {
    const rule = /\.polen-slide\{([^}]*)\}/.exec(htmlDeckSlideCss)?.[1] ?? "";
    const declarations = new Map(
      rule.split(";").map((declaration) => {
        const [property = "", value = ""] = declaration.split(":");
        return [property, value];
      }),
    );
    expect(declarations.get("position")).toBe("absolute!important");
    expect(declarations.get("inset")).toBe("0!important");
    expect(declarations.get("width")).toBe("auto!important");
    expect(declarations.get("height")).toBe("auto!important");
    expect(declarations.get("margin")).toBe("0!important");
    expect(htmlDeckSlideCss).toContain(";background:#fefefc;");
  });

  it("draws text with the same weight on every system unless the theme asks for another", () => {
    expect(htmlDeckSlideCss).toContain(":where(.polen-slide){-webkit-font-smoothing:antialiased;");
  });
});

describe("htmlDeckSlideSteps", () => {
  it("counts the builds of a slide by its highest data-step", () => {
    expect(htmlDeckSlideSteps(deck.slides[1]!.html)).toBe(2);
    expect(htmlDeckSlideSteps('<p data-step="3">a</p><p data-step="1">b</p>')).toBe(3);
    expect(htmlDeckSlideSteps("<p>no builds</p>")).toBe(0);
    expect(htmlDeckSlideSteps('<p data-step="0">x</p><p data-step="99">y</p><p xdata-step="4">z</p>')).toBe(0);
  });
});

describe("files in a deck", () => {
  it("finds files written with the Pólen prefix too", () => {
    const written = { ...deck, css: ".cover{background:url(polen-file:file_0123456789abcdef) center/cover}" };
    expect(htmlDeckFileIds(HtmlDeck.parse(written)).sort()).toEqual(["file_0123456789abcdef", "file_fedcba9876543210"]);
  });

  it("finds the Pólen files the theme and the slides point at, and renames them", () => {
    expect(htmlDeckFileIds(HtmlDeck.parse(deck)).sort()).toEqual(["file_0123456789abcdef", "file_fedcba9876543210"]);
    expect(renameHtmlDeckFiles(deck.css, new Map([["file_0123456789abcdef", "file_aaaaaaaaaaaaaaaa"]]))).toBe(
      ".cover{background:url(moss-file:file_aaaaaaaaaaaaaaaa) center/cover}",
    );
  });
});

describe("fonts and text in a deck", () => {
  it("lists the bundled fonts a deck names, matching whole names only", () => {
    const parsed = HtmlDeck.parse({
      ...deck,
      css: "h1{font-family:'Fraunces',serif} .num{font:600 40px 'JetBrains Mono'} p{font-family:Interstate}",
    });
    expect(htmlDeckFontsUsed(parsed)).toEqual(["Fraunces", "JetBrains Mono"]);
  });

  it("reads the words of every slide and its notes for search", () => {
    const parsed = HtmlDeck.parse(deck);
    expect(htmlDeckSearchText(parsed)).toBe("Northwind Q3\nExpand\nWin back\nOne click per play.");
  });
});

describe("deckSpec", () => {
  it("starts a new deck with one slide and a fresh id", () => {
    const blank = deckSpec.empty();
    expect(HtmlDeck.parse(blank).slides).toHaveLength(1);
    expect(blank.slides[0]?.id).toMatch(/^s_[0-9a-z]{10}$/);
    expect(newHtmlDeckSlideId()).not.toBe(newHtmlDeckSlideId());
    expect(blankHtmlDeck("s_first").slides[0]?.id).toBe("s_first");
  });

  it("renames the files in the theme and in every slide", () => {
    const renamed = deckSpec.files?.rename(
      HtmlDeck.parse(deck),
      new Map([
        ["file_0123456789abcdef", "file_aaaaaaaaaaaaaaaa"],
        ["file_fedcba9876543210", "file_bbbbbbbbbbbbbbbb"],
      ]),
    );
    expect(renamed && deckSpec.files?.ids(renamed)).toEqual(["file_aaaaaaaaaaaaaaaa", "file_bbbbbbbbbbbbbbbb"]);
  });
});

describe("HtmlDeckFrameEvent", () => {
  it("accepts what the frame sends and nothing else", () => {
    expect(HtmlDeckFrameEvent.safeParse({ type: "polen:deck:ready" }).success).toBe(true);
    expect(
      HtmlDeckFrameEvent.safeParse({
        type: "polen:deck:select",
        index: 1,
        path: "3.1.1",
        label: "Win back on price",
        tag: "div",
        selector: "div.card",
        text: true,
        rect: { x: 733, y: 658, w: 420, h: 48 },
      }).success,
    ).toBe(true);
    expect(HtmlDeckFrameEvent.safeParse({ type: "polen:deck:text", index: -1, html: "" }).success).toBe(false);
    expect(HtmlDeckFrameEvent.safeParse({ type: "navigate", url: "https://example.com" }).success).toBe(false);
  });

  it("carries the link a click hit and the link of a selected piece, and refuses anything that is not a link id", () => {
    expect(HtmlDeckFrameEvent.parse({ type: "polen:deck:click" })).toEqual({ type: "polen:deck:click", link: null });
    expect(HtmlDeckFrameEvent.parse({ type: "polen:deck:click", link: "f_diet0001" })).toEqual({
      type: "polen:deck:click",
      link: "f_diet0001",
    });
    expect(HtmlDeckFrameEvent.safeParse({ type: "polen:deck:click", link: "javascript:alert(1)" }).success).toBe(false);
    const selected = HtmlDeckFrameEvent.parse({
      type: "polen:deck:select",
      index: 0,
      path: "2.0",
      label: "Create account",
      tag: "button",
      selector: "button.cta",
      text: true,
      rect: { x: 24, y: 700, w: 327, h: 54 },
      link: "f_diet0001",
    });
    expect(selected).toMatchObject({ link: "f_diet0001" });
  });

  it("carries what Inspect needs about a selected piece, within limits", () => {
    const select = {
      type: "polen:deck:select",
      index: 0,
      path: "1.2",
      label: "Create path",
      tag: "button",
      selector: "button.primary",
      text: true,
      rect: { x: 1260, y: 40, w: 148, h: 40 },
    };
    const inspect = {
      styles: { "background-color": "rgb(255, 193, 26)" },
      tokens: [{ name: "--honey", color: "rgb(255, 193, 26)" }],
      html: "<button>Create path</button>",
    };
    expect(HtmlDeckFrameEvent.parse({ ...select, inspect })).toMatchObject({ inspect });
    expect(HtmlDeckFrameEvent.safeParse({ ...select, inspect: { ...inspect, html: "x".repeat(20_001) } }).success).toBe(
      false,
    );
    expect(
      HtmlDeckFrameEvent.safeParse({ ...select, inspect: { ...inspect, tokens: [{ name: "honey", color: "red" }] } })
        .success,
    ).toBe(false);
    const manyStyles = Object.fromEntries(Array.from({ length: 41 }, (_, index) => [`p${index}`, "1"]));
    expect(HtmlDeckFrameEvent.safeParse({ ...select, inspect: { ...inspect, styles: manyStyles } }).success).toBe(
      false,
    );
  });

  it("says when a selected piece is part of a component copy, and in which slot", () => {
    const select = {
      type: "polen:deck:select",
      index: 0,
      path: "1.0.0",
      label: "Send",
      tag: "span",
      selector: "span",
      text: true,
      rect: { x: 24, y: 700, w: 60, h: 20 },
    };
    expect(HtmlDeckFrameEvent.parse(select)).toMatchObject({ copy: null });
    expect(HtmlDeckFrameEvent.parse({ ...select, copy: { component: "c_button01", slot: "label" } })).toMatchObject({
      copy: { component: "c_button01", slot: "label" },
    });
    expect(HtmlDeckFrameEvent.safeParse({ ...select, copy: { component: "Primary", slot: null } }).success).toBe(false);
    expect(HtmlDeckFrameEvent.safeParse({ ...select, copy: { component: "c_button01", slot: "Label" } }).success).toBe(
      false,
    );
  });

  it("forwards the wheel in frame pixels, with whether it zooms", () => {
    const wheel = { type: "polen:deck:wheel", deltaX: 0, deltaY: -40, zoom: true, x: 187.5, y: 406 };
    expect(HtmlDeckFrameEvent.parse(wheel)).toEqual({ ...wheel, pinch: false });
    expect(HtmlDeckFrameEvent.safeParse({ ...wheel, deltaY: Number.NaN }).success).toBe(false);
  });

  it("tells the piece under the pointer in frame pixels, or that there is none", () => {
    const hover = { type: "polen:deck:hover", index: 0, rect: { x: 990, y: 85, w: 362, h: 122 } };
    expect(HtmlDeckFrameEvent.parse(hover)).toEqual(hover);
    expect(HtmlDeckFrameEvent.safeParse({ ...hover, rect: null }).success).toBe(true);
    expect(HtmlDeckFrameEvent.safeParse({ ...hover, index: -1 }).success).toBe(false);
  });

  it("accepts the layers of a frame up to the limit", () => {
    const layer = { path: "1.0", depth: 1, tag: "button", label: "Create account", link: null };
    expect(HtmlDeckFrameEvent.safeParse({ type: "polen:deck:layers", index: 0, layers: [layer] }).success).toBe(true);
    expect(
      HtmlDeckFrameEvent.safeParse({ type: "polen:deck:layers", index: 0, layers: Array(401).fill(layer) }).success,
    ).toBe(false);
  });
});

describe("HtmlDeckFrameSize", () => {
  it("keeps slides at 1920 x 1080 and frames between 120 and 8000 pixels", () => {
    expect(htmlDeckFrameSlideSize).toEqual({ width: 1920, height: 1080 });
    expect(HtmlDeckFrameSize.safeParse({ width: 375, height: 812 }).success).toBe(true);
    expect(HtmlDeckFrameSize.safeParse({ width: 80, height: 812 }).success).toBe(false);
    expect(HtmlDeckFrameSize.safeParse({ width: 375, height: 9000 }).success).toBe(false);
    expect(HtmlDeckFrameSize.safeParse({ width: 375.5, height: 812 }).success).toBe(false);
  });
});
