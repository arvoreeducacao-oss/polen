import {
  applyDeckOps,
  blankDeckSlide,
  deckLayouts,
  deckPieceFrame,
  deckSlidePieces,
  type DeckSlide,
} from "@polen/shared";
import { describe, expect, it } from "vitest";
import {
  alignGroupScales,
  deckBlueprints,
  itemGroup,
  slideBlueprint,
  slideHeight,
  slideWidth,
  textStyles,
  visibleSpans,
  type TextBlock,
} from "./blueprint.ts";
import { slideOwners } from "./editor/geometry.ts";
import { spanStyle } from "./rich-text-view.tsx";
import { northwindDeck } from "./test-deck.ts";

function textBlocks(slide: DeckSlide, editing = false): TextBlock[] {
  return slideBlueprint(slide, { index: 2, total: 6, footer: "Northwind · July 8", editing }).blocks.filter(
    (block): block is TextBlock => block.kind === "text",
  );
}

describe("slideBlueprint", () => {
  it("keeps every block of every layout inside the slide", () => {
    for (const layout of deckLayouts) {
      const slide = { ...blankDeckSlide(layout, "s_layout1"), items: [{ heading: "A", body: "B", value: "1" }] };
      for (const editing of [false, true]) {
        const blueprint = slideBlueprint(slide, { index: 0, total: 1, footer: "Northwind", editing });
        for (const block of blueprint.blocks) {
          expect(block.frame.x, `${layout} ${block.key}`).toBeGreaterThanOrEqual(0);
          expect(block.frame.y, `${layout} ${block.key}`).toBeGreaterThanOrEqual(0);
          expect(block.frame.x + block.frame.w, `${layout} ${block.key}`).toBeLessThanOrEqual(slideWidth);
          expect(block.frame.y + block.frame.h, `${layout} ${block.key}`).toBeLessThanOrEqual(slideHeight);
        }
      }
    }
  });

  it("draws three cards with a numbered badge on a three column slide", () => {
    const [, , slide] = northwindDeck().slides;
    const blocks = slideBlueprint(slide!, { index: 2, total: 6, footer: "", editing: false }).blocks;
    expect(blocks.filter((block) => block.kind === "card")).toHaveLength(3);
    expect(
      blocks.filter((block) => block.kind === "badge").map((block) => (block.kind === "badge" ? block.label : "")),
    ).toEqual(["1", "2", "3"]);
    const paths = textBlocks(slide!).flatMap((block) => block.spans.map((span) => span.path));
    expect(paths).toContain("items.3.body");
    expect(paths).toContain("kicker");
  });

  it("offers the next empty column only while editing", () => {
    const deck = applyDeckOps(northwindDeck(), [
      { op: "update_slide", index: 3, slide: { items: [{ heading: "Expand in accounts" }] } },
    ]);
    const slide = deck.slides[2]!;
    const viewing = textBlocks(slide).filter((block) => block.key.startsWith("item-"));
    const editing = textBlocks(slide, true).filter((block) => block.key.startsWith("item-"));
    expect(viewing.map((block) => block.key)).toEqual(["item-0"]);
    expect(editing.map((block) => block.key)).toEqual(["item-0", "item-1"]);
    expect(editing[1]?.spans.map((span) => span.path)).toEqual(["items.2.heading", "items.2.body"]);
  });

  it("puts the footer and the page number on content slides only", () => {
    const blueprints = deckBlueprints(northwindDeck());
    const pages = blueprints.map((blueprint) =>
      blueprint.blocks.some((block) => block.kind === "text" && block.key === "page"),
    );
    expect(pages).toEqual([false, true, true, true, true, false]);
    const page = blueprints[3]?.blocks.find((block) => block.key === "page") as TextBlock;
    expect(page.spans[0]?.text).toBe("4 / 6");
  });

  it("hides empty texts when viewing and keeps them as placeholders when editing", () => {
    const slide = blankDeckSlide("title", "s_blank01");
    const [cover] = textBlocks(slide, true);
    expect(visibleSpans(cover!, false)).toEqual([]);
    expect(visibleSpans(cover!, true).map((span) => span.placeholder)).toEqual(["kicker", "title", "subtitle"]);
  });

  it("colors section slides with the section background", () => {
    const slide = blankDeckSlide("section", "s_sect01");
    expect(slideBlueprint(slide, { index: 0, total: 1, footer: "", editing: false }).background).toBe(
      "sectionBackground",
    );
  });

  it("gives the card text the whole card, down to the bottom of the content area", () => {
    const [, , slide] = northwindDeck().slides;
    const blocks = slideBlueprint(slide!, { index: 2, total: 6, footer: "", editing: false }).blocks;
    const card = blocks.find((block) => block.kind === "card");
    const text = blocks.find((block) => block.key === "item-0");
    expect(card!.frame.y + card!.frame.h).toBe(616);
    expect(text!.frame.y + text!.frame.h).toBeLessThanOrEqual(card!.frame.y + card!.frame.h);
  });

  it("keeps big figures on one line so they shrink instead of breaking", () => {
    expect(textStyles.number.noWrap).toBe(true);
    const figure = {
      role: "number" as const,
      path: "items.1.value",
      text: "45 days",
      multiline: false,
      placeholder: null,
      optional: false,
    };
    expect(spanStyle(figure).whiteSpace).toBe("nowrap");
    expect(spanStyle({ ...figure, role: "numberLabel" }).whiteSpace).toBeUndefined();
  });
});

describe("rows of items", () => {
  it("puts the items of a row in one group and leaves the other texts alone", () => {
    const [, figures, columns] = northwindDeck().slides;
    for (const slide of [figures!, columns!]) {
      const blocks = textBlocks(slide);
      const items = blocks.filter((block) => block.key.startsWith("item-"));
      expect(items.length).toBeGreaterThan(1);
      expect(items.every((block) => block.group === itemGroup)).toBe(true);
      expect(blocks.filter((block) => !block.key.startsWith("item-")).every((block) => block.group === null)).toBe(
        true,
      );
    }
  });

  it("gives every member of a group the smallest scale in it", () => {
    const scales = alignGroupScales([
      { key: "title", group: null, scale: 0.6 },
      { key: "item-0", group: itemGroup, scale: 1 },
      { key: "item-1", group: itemGroup, scale: 0.75 },
      { key: "item-2", group: itemGroup, scale: 0.9 },
    ]);
    expect(Object.fromEntries(scales)).toEqual({ title: 0.6, "item-0": 0.75, "item-1": 0.75, "item-2": 0.75 });
  });
});

describe("free placement", () => {
  function columnsSlide(): DeckSlide {
    return northwindDeck().slides[2]!;
  }

  it("moves every block of a layout piece together and scales it into its new frame", () => {
    const slide = columnsSlide();
    const before = slideBlueprint(slide, { index: 2, total: 6, footer: "", editing: false }).blocks;
    const moved = slideBlueprint(
      { ...slide, placements: { "items.3": { frame: { x: 700, y: 400, w: 200, h: 200 } } } },
      { index: 2, total: 6, footer: "", editing: false },
    ).blocks;
    const piece = moved.filter((block) => block.owner === "items.3");
    expect(piece.map((block) => block.key).sort()).toEqual(["badge-2", "card-2", "item-2"]);
    expect(piece.find((block) => block.key === "card-2")?.frame).toEqual({ x: 700, y: 400, w: 200, h: 200 });
    for (const block of piece) {
      expect(block.frame.x).toBeGreaterThanOrEqual(700);
      expect(block.frame.x + block.frame.w).toBeLessThanOrEqual(900.0001);
    }
    expect(moved.find((block) => block.key === "card-0")?.frame).toEqual(
      before.find((block) => block.key === "card-0")?.frame,
    );
  });

  it("draws elements on top of the layout, in layer order, with their own text style", () => {
    const slide: DeckSlide = {
      ...columnsSlide(),
      elements: [
        {
          id: "e_shape001",
          kind: "shape",
          frame: { x: 900, y: 60, w: 200, h: 80 },
          z: 101,
          text: "Q3",
          size: 30,
          color: "onAccent",
          bold: true,
          align: "center",
          anchor: "middle",
          shape: "rounded",
          fill: "accent",
          stroke: "none",
          strokeWidth: 0,
        },
        {
          id: "e_text0001",
          kind: "text",
          frame: { x: 96, y: 630, w: 600, h: 40 },
          z: 100,
          text: "Owners confirm by Friday",
          size: 20,
          color: "#A2382A",
          bold: false,
          align: "left",
          anchor: "top",
          shape: "rect",
          fill: "accentSoft",
          stroke: "none",
          strokeWidth: 0,
        },
      ],
    };
    const blocks = slideBlueprint(slide, { index: 2, total: 6, footer: "", editing: false }).blocks;
    const keys = blocks.map((block) => block.key);
    expect(keys.indexOf("el-e_text0001")).toBeLessThan(keys.indexOf("el-e_shape001"));
    expect(keys.indexOf("item-2")).toBeLessThan(keys.indexOf("el-e_text0001"));
    expect(keys.at(-1)).toBe("page");
    const shape = blocks.find((block) => block.key === "el-e_shape001");
    expect(shape).toMatchObject({ kind: "shape", shape: "rounded", fill: "accent", owner: "e_shape001" });
    const label = blocks.find((block): block is TextBlock => block.key === "el-e_shape001-text");
    expect(label?.frame).toEqual({ x: 914, y: 74, w: 172, h: 52 });
    expect(label?.spans[0]).toMatchObject({
      path: "elements.e_shape001.text",
      optional: true,
      override: { size: 30, weight: 700 },
    });
    const text = blocks.find((block): block is TextBlock => block.key === "el-e_text0001");
    expect(text?.spans[0]?.override?.color).toBe("#A2382A");
  });

  it("brings a layout piece above an element when its layer says so", () => {
    const slide: DeckSlide = {
      ...columnsSlide(),
      placements: { heading: { z: 500 } },
      elements: [
        {
          id: "e_shape001",
          kind: "shape",
          frame: { x: 96, y: 48, w: 400, h: 200 },
          z: 100,
          text: "",
          size: 24,
          color: "text",
          bold: false,
          align: "left",
          anchor: "top",
          shape: "rect",
          fill: "accentSoft",
          stroke: "none",
          strokeWidth: 0,
        },
      ],
    };
    const keys = slideBlueprint(slide, { index: 2, total: 6, footer: "", editing: false }).blocks.map(
      (block) => block.key,
    );
    expect(keys.indexOf("el-e_shape001")).toBeLessThan(keys.indexOf("heading"));
  });

  it("draws nothing from the layout on a free slide", () => {
    const blocks = textBlocks(blankDeckSlide("free"));
    expect(blocks.map((block) => block.key)).toEqual([]);
  });
});

describe("piece frames for the edit tools", () => {
  it("match where the editor draws every piece of every layout", () => {
    const item = { heading: "Q3", body: "Close the renewals", value: "$2.4M" };
    for (const layout of deckLayouts) {
      for (const count of [1, 2, 3, 4, 6]) {
        const slide = { ...blankDeckSlide(layout, "s_pieces1"), items: Array.from({ length: count }, () => item) };
        const owners = slideOwners(slideBlueprint(slide, { index: 1, total: 3, footer: "", editing: true }));
        for (const owner of owners) {
          const piece = deckSlidePieces(slide).find((id) => id === owner.id);
          if (piece)
            expect(deckPieceFrame(slide, piece), `${layout} with ${count} items, ${piece}`).toEqual(owner.frame);
        }
        expect(owners.length, layout).toBeGreaterThanOrEqual(layout === "free" ? 0 : 1);
      }
    }
  });
});
