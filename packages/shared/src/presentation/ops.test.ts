import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DeckError, DeckInput, blankDeckSlide, parseDeck, serializeDeck, type Deck } from "./deck.ts";
import { kickoffDeckInput, sequentialSlideIds } from "./fixtures.ts";
import {
  DeckOp,
  adaptSlideToLayout,
  applyDeckOps,
  deckFromModelInput,
  describeDeckEdit,
  setDeckSlideText,
} from "./ops.ts";
import { deckToModelView } from "./view.ts";

function kickoff(): Deck {
  return deckFromModelInput(kickoffDeckInput, sequentialSlideIds());
}

function errorOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof DeckError) return error.message;
    throw error;
  }
  throw new Error("expected a DeckError");
}

describe("deckFromModelInput", () => {
  it("builds a deck with ids, defaults and padded table rows", () => {
    const deck = kickoff();
    expect(deck.slides.map((slide) => slide.id)).toEqual([
      "s_test0001",
      "s_test0002",
      "s_test0003",
      "s_test0004",
      "s_test0005",
      "s_test0006",
    ]);
    expect(deck.slides[0]?.notes).toBe("");
    expect(deck.slides[1]?.items[0]).toEqual({ heading: "", body: "in new annual contracts", value: "$2.4M" });
    expect(deck.slides[4]?.table?.rows[1]).toEqual(["Win back", "Diego Rocha", ""]);
    expect(parseDeck(serializeDeck(deck))).toEqual(deck);
  });

  it("explains a chart whose series does not match the categories, counting from 1", () => {
    const message = errorOf(() =>
      deckFromModelInput({
        slides: [
          { layout: "title", title: "Q3" },
          { layout: "chart", title: "Pipeline", chart: { categories: ["A", "B"], series: [{ values: [1] }] } },
        ],
      }),
    );
    expect(message).toBe("Invalid presentation. slide 2, chart.series.1.values: has 1 values for 2 categories");
  });

  it("refuses an unknown layout and an image from outside Pólen", () => {
    expect(errorOf(() => deckFromModelInput({ slides: [{ layout: "hero" }] }))).toContain("slide 1, layout");
    expect(
      errorOf(() =>
        deckFromModelInput({
          slides: [{ layout: "image_text", image: { fileId: "https://tracker.example/pixel.png" } }],
        }),
      ),
    ).toContain("slide 1, image.fileId");
  });

  it("refuses a row with more cells than the header", () => {
    const message = errorOf(() =>
      deckFromModelInput({ slides: [{ layout: "table", table: { header: ["A"], rows: [["1", "2"]] } }] }),
    );
    expect(message).toContain("slide 1, table.rows.1: has 2 cells but the header has 1");
  });

  it("produces an input schema every provider can read, without unions", () => {
    const schema = JSON.stringify(z.toJSONSchema(DeckInput, { io: "input" }));
    expect(schema).not.toContain("anyOf");
    expect(schema).not.toContain("oneOf");
  });
});

describe("applyDeckOps", () => {
  it("inserts, moves and deletes slides in order", () => {
    const ids = sequentialSlideIds();
    const deck = deckFromModelInput(kickoffDeckInput, ids);
    const next = applyDeckOps(
      deck,
      [
        { op: "insert_slide", index: 2, slide: { layout: "section", title: "Where we are" } },
        { op: "move_slide", index: 7, to: 1 },
        { op: "delete_slide", index: 2 },
      ],
      ids,
    );
    expect(next.slides.map((slide) => slide.title)).toEqual([
      "Thank you",
      "Where we are",
      "The goals",
      "Three plays for Q3",
      "Pipeline by stage",
      "Owners",
    ]);
    expect(next.slides[1]?.id).toBe("s_test0007");
    expect(deck.slides).toHaveLength(6);
  });

  it("adds a slide at the end when no index is given", () => {
    const next = applyDeckOps(kickoff(), [{ op: "insert_slide", slide: { layout: "bullets", body: "- One" } }]);
    expect(next.slides.at(-1)?.layout).toBe("bullets");
  });

  it("updates only the fields sent and keeps the slide id", () => {
    const deck = kickoff();
    const next = applyDeckOps(deck, [{ op: "update_slide", index: 3, slide: { title: "Three plays" } }]);
    expect(next.slides[2]?.title).toBe("Three plays");
    expect(next.slides[2]?.items).toEqual(deck.slides[2]?.items);
    expect(next.slides[2]?.notes).toBe("Open with the renewal list.");
    expect(next.slides[2]?.id).toBe(deck.slides[2]?.id);
  });

  it("carries the columns into bullets when the layout changes", () => {
    const next = applyDeckOps(kickoff(), [{ op: "update_slide", index: 3, slide: { layout: "bullets" } }]);
    expect(next.slides[2]?.layout).toBe("bullets");
    expect(next.slides[2]?.body).toBe(
      [
        "- Expand in accounts: The 40 accounts that renew before December.",
        "- Win back on price: Teams we lost to price in Q1.",
        "- Partner channels: Two partners in Spain.",
      ].join("\n"),
    );
    expect(next.slides[2]?.items).toHaveLength(3);
  });

  it("changes one text by path", () => {
    const next = applyDeckOps(kickoff(), [
      { op: "set_text", index: 3, path: "items.2.body", text: "Teams we lost to price in Q1 and Q2." },
      { op: "set_text", index: 5, path: "table.rows.2.3", text: "Oct 15" },
      { op: "set_text", index: 4, path: "chart.categories.1", text: "Qualified leads" },
    ]);
    expect(next.slides[2]?.items[1]?.body).toBe("Teams we lost to price in Q1 and Q2.");
    expect(next.slides[4]?.table?.rows[1]).toEqual(["Win back", "Diego Rocha", "Oct 15"]);
    expect(next.slides[3]?.chart?.categories[0]).toBe("Qualified leads");
  });

  it("changes the theme and the footer", () => {
    const next = applyDeckOps(kickoff(), [{ op: "set_deck", theme: "graphite", footer: "Northwind · July 9" }]);
    expect(next.theme).toBe("graphite");
    expect(next.footer).toBe("Northwind · July 9");
  });

  it("sets the transition of one slide or of every slide", () => {
    const one = applyDeckOps(kickoff(), [{ op: "update_slide", index: 2, slide: { transition: "push" } }]);
    expect(one.slides.map((slide) => slide.transition)).toEqual(["none", "push", "none", "none", "none", "none"]);
    const all = applyDeckOps(one, [{ op: "set_deck", transition: "fade" }]);
    expect(all.slides.every((slide) => slide.transition === "fade")).toBe(true);
    expect(all.theme).toBe(one.theme);
    expect(errorOf(() => applyDeckOps(all, [{ op: "set_deck" }]))).toBe(
      "Op 1 (set_deck): set_deck needs theme, footer or transition.",
    );
  });

  it("says which op failed and why", () => {
    const deck = kickoff();
    expect(
      errorOf(() =>
        applyDeckOps(deck, [
          { op: "move_slide", index: 1, to: 2 },
          { op: "delete_slide", index: 9 },
        ]),
      ),
    ).toBe("Op 2 (delete_slide): There is no slide 9; the presentation has 6.");
    expect(errorOf(() => applyDeckOps(deck, [{ op: "set_text", index: 1, path: "items.1.body", text: "x" }]))).toBe(
      "Op 1 (set_text): A title slide does not show items. Change the layout with update_slide first, or pick another path.",
    );
    expect(errorOf(() => applyDeckOps(deck, [{ op: "set_text", index: 3, path: "items.1.color", text: "x" }]))).toBe(
      'Op 1 (set_text): This slide has no text at "items.1.color".',
    );
    expect(errorOf(() => applyDeckOps(deck, [{ op: "rename_slide", index: 1 }]))).toContain("op 1, op:");
    expect(errorOf(() => applyDeckOps(deck, []))).toContain("Invalid operations.");
  });

  it("keeps at least one slide", () => {
    const deck = deckFromModelInput({ slides: [{ layout: "title", title: "Only" }] });
    expect(errorOf(() => applyDeckOps(deck, [{ op: "delete_slide", index: 1 }]))).toContain("at least one slide");
  });

  it("does not let an update break the chart", () => {
    const message = errorOf(() =>
      applyDeckOps(kickoff(), [
        { op: "update_slide", index: 4, slide: { chart: { categories: ["A"], series: [{ values: [1, 2] }] } } },
      ]),
    );
    expect(message).toBe("Invalid operations. op 1, slide.chart.series.1.values: has 2 values for 1 categories");
  });
});

describe("setDeckSlideText", () => {
  it("appends a new column when the path is one past the end", () => {
    const slide = { ...blankDeckSlide("three_columns", "s_cols01"), items: [{ heading: "One", body: "", value: "" }] };
    const next = setDeckSlideText(slide, "items.2.heading", "Two");
    expect(next.items.map((item) => item.heading)).toEqual(["One", "Two"]);
    expect(() => setDeckSlideText(slide, "items.4.heading", "Four")).toThrow(DeckError);
  });

  it("refuses a text longer than the field allows", () => {
    const slide = blankDeckSlide("title", "s_title1");
    expect(() => setDeckSlideText(slide, "kicker", "x".repeat(81))).toThrow(DeckError);
  });
});

describe("adaptSlideToLayout", () => {
  it("turns bullets into columns and keeps the bullets", () => {
    const slide = { ...blankDeckSlide("bullets", "s_bull01"), body: "- Expand: 40 accounts\n- Win back" };
    const next = adaptSlideToLayout(slide, "two_columns");
    expect(next.items).toEqual([
      { heading: "Expand", body: "40 accounts", value: "" },
      { heading: "Win back", body: "", value: "" },
    ]);
    expect(next.body).toBe(slide.body);
    expect(adaptSlideToLayout(next, "bullets").body).toBe(slide.body);
  });
});

describe("free elements", () => {
  const ids = sequentialSlideIds;

  function withElements(): Deck {
    const source = ids();
    const deck = deckFromModelInput(kickoffDeckInput, source);
    return applyDeckOps(
      deck,
      [
        {
          op: "add_element",
          index: 3,
          element: { kind: "text", frame: { x: 96, y: 630, w: 600, h: 40 }, text: "Owners confirm by **Friday**" },
        },
        {
          op: "add_element",
          index: 3,
          element: {
            kind: "shape",
            shape: "rounded",
            frame: { x: 1000, y: 60, w: 180, h: 60 },
            text: "Q3",
            fill: "accent",
          },
        },
      ],
      source,
    );
  }

  it("adds text and shapes on top of the layout, with ids and defaults", () => {
    const slide = withElements().slides[2];
    expect(slide?.elements.map((element) => [element.id, element.kind, element.z])).toEqual([
      ["e_test0001", "text", 100],
      ["e_test0002", "shape", 101],
    ]);
    expect(slide?.elements[1]).toMatchObject({ shape: "rounded", fill: "accent", stroke: "none", size: 24 });
  });

  it("moves a layout piece or an element to a frame and puts the layout back", () => {
    const moved = applyDeckOps(withElements(), [
      { op: "place", index: 3, target: "items.2", frame: { x: 500, y: 300, w: 300, h: 320 } },
      { op: "place", index: 3, target: "e_test0001", frame: { x: 96, y: 640, w: 500, h: 40 } },
    ]);
    const slide = moved.slides[2];
    expect(slide?.placements["items.2"]?.frame).toEqual({ x: 500, y: 300, w: 300, h: 320 });
    expect(slide?.elements[0]?.frame).toEqual({ x: 96, y: 640, w: 500, h: 40 });
    expect(applyDeckOps(moved, [{ op: "reset_layout", index: 3 }]).slides[2]?.placements).toEqual({});
    expect(
      errorOf(() =>
        applyDeckOps(moved, [{ op: "place", index: 1, target: "chart", frame: { x: 0, y: 0, w: 10, h: 10 } }]),
      ),
    ).toBe("Op 1 (place): A title slide has no chart. The outline lists its pieces.");
  });

  it("brings a piece or an element to the front and sends it back", () => {
    const front = applyDeckOps(withElements(), [{ op: "arrange", index: 3, target: "heading", order: "front" }]);
    const slide = front.slides[2];
    const top = Math.max(...(slide?.elements.map((element) => element.z) ?? []));
    expect(slide?.placements.heading?.z).toBeGreaterThan(top - 100);
    const back = applyDeckOps(front, [{ op: "arrange", index: 3, target: "e_test0002", order: "back" }]);
    const shape = back.slides[2]?.elements[1];
    const lowestPiece = Math.min(
      ...Object.values(back.slides[2]?.placements ?? {}).map((placement) => placement.z ?? 0),
    );
    expect((shape?.z ?? 0) - 100).toBeLessThan(lowestPiece);
  });

  it("changes, retypes and removes an element, and edits its text by path", () => {
    const deck = applyDeckOps(withElements(), [
      { op: "update_element", index: 3, target: "e_test0002", element: { fill: "#C7861C", strokeWidth: 2 } },
      { op: "set_text", index: 3, path: "elements.e_test0001.text", text: "Owners confirm by Monday" },
      { op: "delete_element", index: 3, target: "e_test0002" },
    ]);
    expect(deck.slides[2]?.elements.map((element) => [element.id, element.text])).toEqual([
      ["e_test0001", "Owners confirm by Monday"],
    ]);
    expect(errorOf(() => applyDeckOps(deck, [{ op: "delete_element", index: 3, target: "e_missing1" }]))).toBe(
      "Op 1 (delete_element): This slide has no element e_missing1. The outline lists its elements.",
    );
  });

  it("builds a free slide made only of elements from model input", () => {
    const deck = deckFromModelInput(
      {
        slides: [
          {
            layout: "free",
            elements: [
              { kind: "shape", shape: "ellipse", frame: { x: 540, y: 260, w: 200, h: 200 }, fill: "accent" },
              { kind: "text", frame: { x: 96, y: 96, w: 800, h: 80 }, text: "Northwind in one picture", size: 48 },
            ],
          },
        ],
      },
      ids(),
    );
    expect(deck.slides[0]?.layout).toBe("free");
    expect(deck.slides[0]?.elements.map((element) => [element.id, element.z])).toEqual([
      ["e_test0001", 100],
      ["e_test0002", 101],
    ]);
  });

  it("refuses elements without what their kind needs", () => {
    expect(
      errorOf(() =>
        applyDeckOps(kickoff(), [
          { op: "add_element", index: 1, element: { kind: "chart", frame: { x: 0, y: 0, w: 400, h: 300 } } },
        ]),
      ),
    ).toBe("Op 1 (add_element): New element: chart: is needed for a chart");
  });
});

describe("editor parity", () => {
  function withElements(): Deck {
    const source = sequentialSlideIds();
    return applyDeckOps(
      deckFromModelInput(kickoffDeckInput, source),
      [
        {
          op: "add_element",
          index: 3,
          element: { kind: "text", frame: { x: 100, y: 100, w: 100, h: 50 }, text: "Renewals" },
        },
        {
          op: "add_element",
          index: 3,
          element: { kind: "shape", shape: "ellipse", frame: { x: 400, y: 130, w: 60, h: 80 }, fill: "accent" },
        },
        {
          op: "add_element",
          index: 3,
          element: {
            kind: "table",
            frame: { x: 700, y: 90, w: 120, h: 40 },
            table: { header: ["Account", "Owner"], rows: [["Contoso", "Marta Silva"]] },
          },
        },
        { op: "place", index: 3, target: "heading", frame: { x: 96, y: 48, w: 900, h: 180 } },
        { op: "update_slide", index: 3, slide: { background: "#1F3A5F" } },
      ],
      source,
    );
  }

  it("duplicates a slide right after it, with its elements, placements and background under new ids", () => {
    const deck = withElements();
    const next = applyDeckOps(deck, [{ op: "duplicate_slide", index: 3 }], {
      newSlideId: () => "s_copy0001",
      newElementId: (() => {
        let count = 0;
        return () => `e_copy000${++count}`;
      })(),
    });
    const [original, copy] = [next.slides[2], next.slides[3]];
    expect(next.slides).toHaveLength(deck.slides.length + 1);
    expect(copy?.id).toBe("s_copy0001");
    expect(copy?.elements.map((element) => element.id)).toEqual(["e_copy0001", "e_copy0002", "e_copy0003"]);
    expect({ ...copy, id: original?.id, elements: original?.elements }).toEqual(original);
    expect(copy?.elements.map(({ id: _id, ...rest }) => rest)).toEqual(
      original?.elements.map(({ id: _id, ...rest }) => rest),
    );
    expect(next.slides[4]?.id).toBe(deck.slides[3]?.id);
  });

  it("duplicates an element on top, 24 px away or where the frame says, and never a layout piece", () => {
    const deck = withElements();
    const next = applyDeckOps(deck, [
      { op: "duplicate_element", index: 3, target: "e_test0002" },
      { op: "duplicate_element", index: 3, target: "e_test0001", frame: { x: 600, y: 500, w: 100, h: 50 } },
    ]);
    const elements = next.slides[2]?.elements ?? [];
    expect(elements).toHaveLength(5);
    const [shapeCopy, textCopy] = elements.slice(3);
    expect(shapeCopy).toMatchObject({ kind: "shape", shape: "ellipse", fill: "accent" });
    expect(shapeCopy?.frame).toEqual({ x: 424, y: 154, w: 60, h: 80 });
    expect(textCopy).toMatchObject({ text: "Renewals", frame: { x: 600, y: 500, w: 100, h: 50 } });
    expect(shapeCopy?.z).toBeGreaterThan(Math.max(...elements.slice(0, 3).map((element) => element.z)));
    expect(textCopy?.z).toBeGreaterThan(shapeCopy?.z ?? 0);
    expect(errorOf(() => applyDeckOps(deck, [{ op: "duplicate_element", index: 3, target: "heading" }]))).toBe(
      "Op 1 (duplicate_element): heading is a layout piece and cannot be copied. Copy elements only.",
    );
  });

  it("aligns pieces and elements to their shared bounds, and one alone to the slide", () => {
    const deck = withElements();
    const top = applyDeckOps(deck, [
      { op: "align", index: 3, targets: ["e_test0001", "e_test0002", "e_test0003"], edge: "top" },
    ]);
    expect(top.slides[2]?.elements.map((element) => element.frame.y)).toEqual([90, 90, 90]);
    const right = applyDeckOps(deck, [{ op: "align", index: 3, targets: ["heading", "e_test0003"], edge: "right" }]);
    expect(right.slides[2]?.placements.heading?.frame).toEqual({ x: 96, y: 48, w: 900, h: 180 });
    expect(right.slides[2]?.elements[2]?.frame.x).toBe(876);
    const centered = applyDeckOps(deck, [{ op: "align", index: 3, targets: ["e_test0001"], edge: "center" }]);
    expect(centered.slides[2]?.elements[0]?.frame).toEqual({ x: 590, y: 100, w: 100, h: 50 });
    const unplaced = applyDeckOps(deck, [{ op: "align", index: 3, targets: ["items.1"], edge: "bottom" }]);
    expect(unplaced.slides[2]?.placements["items.1"]?.frame).toEqual({ x: 96, y: 380, w: 344, h: 340 });
  });

  it("spreads three or more evenly and gives several the size of the first", () => {
    const deck = withElements();
    const spread = applyDeckOps(deck, [
      { op: "distribute", index: 3, targets: ["e_test0001", "e_test0002", "e_test0003"], axis: "horizontal" },
    ]);
    expect(spread.slides[2]?.elements.map((element) => element.frame.x)).toEqual([100, 420, 700]);
    const sized = applyDeckOps(deck, [{ op: "same_size", index: 3, targets: ["e_test0003", "e_test0001"] }]);
    expect(sized.slides[2]?.elements.map((element) => [element.frame.w, element.frame.h])).toEqual([
      [120, 40],
      [60, 80],
      [120, 40],
    ]);
    expect(
      errorOf(() =>
        applyDeckOps(deck, [{ op: "distribute", index: 3, targets: ["e_test0001", "e_test0002"], axis: "vertical" }]),
      ),
    ).toBe("Op 1 (distribute): distribute needs targets with at least 3 pieces or elements.");
    expect(
      errorOf(() => applyDeckOps(deck, [{ op: "same_size", index: 3, targets: ["e_test0001", "e_test0001"] }])),
    ).toBe("Op 1 (same_size): same_size lists a target twice.");
    expect(errorOf(() => applyDeckOps(deck, [{ op: "align", index: 3, targets: ["chart"], edge: "left" }]))).toBe(
      "Op 1 (align): This slide has no piece or element chart. The outline lists them.",
    );
  });

  it("adds and removes rows and columns of a table slide at any position", () => {
    const deck = kickoff();
    const next = applyDeckOps(deck, [
      { op: "insert_row", index: 5, at: 1, cells: ["Partners", "Ana Costa"] },
      { op: "insert_row", index: 5 },
      { op: "insert_column", index: 5, at: 2, text: "Region", cells: ["Spain", "US"] },
      { op: "delete_row", index: 5, at: 3 },
      { op: "delete_column", index: 5, at: 4 },
    ]);
    expect(next.slides[4]?.table).toEqual({
      header: ["Play", "Region", "Owner"],
      rows: [
        ["Partners", "Spain", "Ana Costa"],
        ["Expand", "US", "Marta Silva"],
        ["", "", ""],
      ],
    });
  });

  it("changes a table element by its id and says why a table change cannot apply", () => {
    const deck = withElements();
    const next = applyDeckOps(deck, [
      { op: "insert_column", index: 3, target: "e_test0003", text: "Due" },
      { op: "insert_row", index: 3, target: "e_test0003", cells: ["Fabrikam", "Diego Rocha", "Oct 15"] },
    ]);
    expect(next.slides[2]?.elements[2]?.table).toEqual({
      header: ["Account", "Owner", "Due"],
      rows: [
        ["Contoso", "Marta Silva", ""],
        ["Fabrikam", "Diego Rocha", "Oct 15"],
      ],
    });
    expect(errorOf(() => applyDeckOps(deck, [{ op: "insert_row", index: 3 }]))).toBe(
      "Op 1 (insert_row): A three_columns slide has no table of its own. Name a table element with target.",
    );
    expect(errorOf(() => applyDeckOps(deck, [{ op: "delete_row", index: 3, target: "e_test0002", at: 1 }]))).toBe(
      "Op 1 (delete_row): e_test0002 is a shape, not a table.",
    );
    expect(errorOf(() => applyDeckOps(deck, [{ op: "delete_row", index: 3, target: "e_test0003", at: 2 }]))).toBe(
      "Op 1 (delete_row): There is no row 2; the table has 1.",
    );
    expect(
      errorOf(() =>
        applyDeckOps(deck, [
          { op: "delete_column", index: 3, target: "e_test0003", at: 1 },
          { op: "delete_column", index: 3, target: "e_test0003", at: 1 },
        ]),
      ),
    ).toBe("Op 2 (delete_column): A table keeps at least one column.");
    expect(
      errorOf(() => applyDeckOps(deck, [{ op: "insert_row", index: 3, target: "e_test0003", cells: ["a", "b", "c"] }])),
    ).toBe("Op 1 (insert_row): The row has 3 cells but the table has 2 columns.");
  });

  it("sets a slide background, shows it in the outline and gives the theme's back", () => {
    const deck = withElements();
    expect(deck.slides[2]?.background).toBe("#1F3A5F");
    expect(deckToModelView(deck)).toContain("  background: #1F3A5F");
    const inserted = applyDeckOps(deck, [
      { op: "insert_slide", slide: { layout: "section", background: "accentSoft" } },
    ]);
    expect(inserted.slides.at(-1)?.background).toBe("accentSoft");
    const reset = applyDeckOps(deck, [{ op: "update_slide", index: 3, slide: { background: "theme" } }]);
    expect(reset.slides[2]).not.toHaveProperty("background");
    expect(
      errorOf(() => applyDeckOps(deck, [{ op: "update_slide", index: 3, slide: { background: "none" } }])),
    ).toContain("op 1, slide.background");
  });

  it("lists the elements an edit added", () => {
    const deck = withElements();
    const next = applyDeckOps(deck, [{ op: "duplicate_element", index: 3, target: "e_test0001" }], {
      newElementId: () => "e_copy0001",
    });
    expect(describeDeckEdit(deck, next, 1)).toBe("1 change applied. New elements on slide 3: e_copy0001.");
    expect(describeDeckEdit(deck, deck, 2)).toBe("2 changes applied.");
  });

  it("produces an operation schema every provider can read, without unions", () => {
    const schema = JSON.stringify(z.toJSONSchema(DeckOp, { io: "input" }));
    expect(schema).not.toContain("anyOf");
    expect(schema).not.toContain("oneOf");
  });
});
