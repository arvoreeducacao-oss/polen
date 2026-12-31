import { describe, expect, it } from "vitest";
import { Deck, HtmlDeck, maxDriveCommentMentions, Video, type DocumentContent } from "@polen/shared";
import { boardFromModelInput } from "@polen/shared/board";
import { Workbook } from "@polen/shared/spreadsheet";
import {
  boardCommentAnchor,
  spreadsheetCellAnchor,
  commentMentions,
  documentBlockAnchor,
  documentRowAnchor,
  presentationSlideAnchor,
  videoMomentAnchor,
} from "./comment-mcp.ts";

describe("mentions written in a comment", () => {
  it("mentions the people it finds and keeps the rest as text", async () => {
    const written = await commentMentions("@[Ada Park] and @[Nobody] and @[Ada Park] again", async (name) =>
      name === "Ada Park" ? { personId: "person_ada_0001", name: "Ada Park" } : null,
    );
    expect(written).toEqual({
      body: "@Ada Park and @Nobody and @Ada Park again",
      mentions: ["person_ada_0001"],
      unmatched: ["Nobody"],
    });
  });

  it("looks up at most the mention limit, all at once", async () => {
    const asked: string[] = [];
    const names = Array.from({ length: maxDriveCommentMentions + 5 }, (_, index) => `@[Person ${index}]`);
    const written = await commentMentions(names.join(" "), async (name) => {
      asked.push(name);
      return { personId: `person_${name.replace(/\D/g, "").padStart(8, "0")}`, name };
    });
    expect(asked).toHaveLength(maxDriveCommentMentions);
    expect(written.mentions).toHaveLength(maxDriveCommentMentions);
    expect(written.unmatched).toHaveLength(5);
  });
});

describe("block anchors an agent asks for", () => {
  const content: DocumentContent = {
    schemaVersion: 1,
    blocks: [
      {
        id: "para0001",
        type: "paragraph",
        content: [{ type: "text", text: "At the decision, the point gets an   owner and a line in Decisions." }],
      },
      { id: "image0001", type: "image", props: { url: "", name: "signup-flow.png", caption: "" } },
      { id: "line0001", type: "divider" },
    ],
  };

  it("takes the whole block with what it says, or a passage it really has", () => {
    expect(documentBlockAnchor(content, "para0001")).toEqual({
      block: "para0001",
      kind: "paragraph",
      span: "block",
      quote: "At the decision, the point gets an owner and a line in Decisions.",
    });
    expect(documentBlockAnchor(content, "para0001", "an owner and\na line")).toEqual({
      block: "para0001",
      kind: "paragraph",
      span: "passage",
      quote: "an owner and a line",
    });
    expect(documentBlockAnchor(content, "image0001")).toEqual({
      block: "image0001",
      kind: "image",
      span: "block",
      quote: "signup-flow.png",
    });
  });

  it("refuses a missing block, a divider and words the block does not have", () => {
    expect(() => documentBlockAnchor(content, "nope0001")).toThrow();
    expect(() => documentBlockAnchor(content, "line0001")).toThrow(/divider/);
    expect(() => documentBlockAnchor(content, "para0001", "a manager")).toThrow(/does not say/);
  });
});

describe("row anchors an agent asks for", () => {
  const cell = (value: string) => [{ type: "text" as const, text: value, styles: {} }];
  const content = {
    schemaVersion: 1,
    blocks: [
      {
        id: "terms001",
        type: "table",
        props: {},
        children: [],
        content: {
          type: "tableContent",
          headerRows: 1,
          rows: [{ cells: [cell("Term"), cell("Choice")] }, { cells: [cell("Product name"), cell("Northwind")] }],
        },
      },
    ],
  } as unknown as DocumentContent;

  it("puts a comment on a row of a table with only text columns", () => {
    expect(documentRowAnchor(content, "terms001", 1)).toEqual({
      block: "terms001",
      row: "r00001",
      quote: "Product name",
    });
    expect(() => documentRowAnchor(content, "terms001", 2)).toThrow(/no row 2/);
  });
});

describe("slide anchors an agent asks for", () => {
  const deck = Deck.parse({
    schemaVersion: 1,
    slides: [
      { id: "s_cover00001", layout: "title", title: "Northwind **review**" },
      {
        id: "s_results01",
        layout: "big_numbers",
        title: "Quarter results",
        items: [{ value: "+18%", body: "readers" }],
        elements: [{ id: "e_badge0001", kind: "text", frame: { x: 10, y: 10, w: 200, h: 80 }, text: "Draft" }],
      },
    ],
  });
  const html = HtmlDeck.parse({
    schemaVersion: 1,
    slides: [{ id: "s_intro0001", html: "<section><h1>Hello &amp; welcome</h1><p>Agenda</p></section>" }],
  });

  it("takes a slide by position, with a piece or an element when asked", () => {
    const presentation = { kind: "presentation" as const, content: deck };
    expect(presentationSlideAnchor(presentation, 1)).toEqual({ slide: "s_cover00001", title: "Northwind review" });
    expect(presentationSlideAnchor(presentation, 2, "items.1")).toEqual({
      slide: "s_results01",
      title: "Quarter results",
      piece: { id: "items.1", label: "+18%" },
    });
    expect(presentationSlideAnchor(presentation, 2, "e_badge0001").piece).toEqual({
      id: "e_badge0001",
      label: "Draft",
    });
    expect(presentationSlideAnchor({ kind: "deck", content: html }, 1)).toEqual({
      slide: "s_intro0001",
      title: "Hello & welcome",
    });
  });

  it("refuses a slide that is not there, a piece the slide lacks and pieces of an HTML slide", () => {
    const presentation = { kind: "presentation" as const, content: deck };
    expect(() => presentationSlideAnchor(presentation, 3)).toThrow("There is no slide 3");
    expect(() => presentationSlideAnchor(presentation, 1, "chart")).toThrow("has no piece or element chart");
    expect(() => presentationSlideAnchor(presentation, 2, "e_missing01")).toThrow("has no piece or element");
    expect(() => presentationSlideAnchor({ kind: "deck", content: html }, 1, "heading")).toThrow("whole slide");
  });
});

describe("board anchors an agent asks for", () => {
  it("takes an element by id with its kind and text, and names a missing one", () => {
    const built = boardFromModelInput({
      elements: [{ id: "q", type: "sticky", text: "Interview five teachers", x: 0, y: 0 }],
    });
    if (!built.ok) throw new Error(built.error);
    expect(boardCommentAnchor(built.scene, "q")).toEqual({
      piece: "q",
      kind: "note",
      label: "Interview five teachers",
    });
    expect(() => boardCommentAnchor(built.scene, "gone")).toThrow("The board has no element gone.");
  });
});

describe("cell anchors an agent asks for", () => {
  it("resolves the sheet and the range, and names a missing sheet", () => {
    const workbook = Workbook.parse({
      schemaVersion: 1,
      sheets: [{ id: "sheet-1", name: "2026", cells: { C1: { value: "Readers" }, C5: { value: 1240 } } }],
    });
    expect(spreadsheetCellAnchor(workbook, undefined, "C5")).toEqual({
      sheet: "sheet-1",
      sheetName: "2026",
      range: "C5",
      header: "Readers",
      quote: "1240",
    });
    expect(() => spreadsheetCellAnchor(workbook, "2025", "C5")).toThrow("There is no sheet named 2025.");
  });
});

describe("video moments an agent asks for", () => {
  const video = Video.parse({
    schemaVersion: 1,
    css: "",
    scenes: [
      { id: "s_open0001", name: "Opening", seconds: 3, html: "<h1>Northwind</h1>" },
      { id: "s_grow0001", name: "Growth", seconds: 6, html: "<p>1,200 orders</p>" },
    ],
  });

  it("finds the scene of a second of the whole video", () => {
    expect(videoMomentAnchor(video, 4.5)).toEqual({
      scene: "s_grow0001",
      title: "Growth",
      seconds: 1.5,
      at: 4.5,
      mark: [],
    });
    expect(() => videoMomentAnchor(video, 12)).toThrow("12 is past its end");
  });
});
