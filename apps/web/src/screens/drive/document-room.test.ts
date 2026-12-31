import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Deck, Design, HtmlDeck, blankDesign, blankHtmlDeck, presentationSpec } from "@polen/shared";
import { readLiveRoom } from "@polen/shared/live-room";
import { BoardScene } from "@polen/shared/board";
import { Workbook } from "@polen/shared/spreadsheet";
import { seedStateOf } from "./document-room.tsx";

const workbook = Workbook.parse({
  schemaVersion: 1,
  sheets: [
    {
      id: "sheet-1",
      name: "Projection",
      cells: { A1: { value: "State" }, A2: { value: "Ohio" }, B2: { value: 276 }, B3: { formula: "=SUM(B2:B2)" } },
    },
  ],
});

describe("seedStateOf", () => {
  it("opens a spreadsheet room with the workbook the person is looking at", () => {
    const state = seedStateOf("spreadsheet", JSON.stringify(workbook));
    expect(state).not.toBeNull();
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state ?? new Uint8Array());
    const room = readLiveRoom(doc);
    expect(room?.kind).toBe("spreadsheet");
    expect(Workbook.parse(room?.content)).toEqual(workbook);
  });

  it("opens a board room with each shape by its id", () => {
    const scene = BoardScene.parse({
      schemaVersion: 1,
      type: "excalidraw",
      version: 2,
      source: "moss",
      elements: [
        { id: "plan", type: "rectangle", x: 0, y: 0, width: 120, height: 60 },
        { id: "note", type: "text", x: 10, y: 80, text: "Kickoff" },
      ],
      appState: { viewBackgroundColor: "#ffffff" },
      files: {},
    });
    const doc = new Y.Doc();
    Y.applyUpdate(doc, seedStateOf("board", JSON.stringify(scene)) ?? new Uint8Array());
    const room = readLiveRoom(doc);
    expect(room?.kind).toBe("board");
    expect(BoardScene.parse(room?.content)).toEqual(scene);
  });

  it("opens a presentation room with each slide by its id", () => {
    const blank = presentationSpec.empty();
    const deck = { ...blank, slides: blank.slides.map((slide) => ({ ...slide, title: "Northwind kickoff" })) };
    const doc = new Y.Doc();
    Y.applyUpdate(doc, seedStateOf("presentation", JSON.stringify(deck)) ?? new Uint8Array());
    const room = readLiveRoom(doc);
    expect(room?.kind).toBe("presentation");
    expect(Deck.parse(room?.content)).toEqual(Deck.parse(deck));
  });

  it("opens an HTML deck room and a design room with each slide or screen by its id", () => {
    const deck = blankHtmlDeck("s_kickoff");
    const deckDoc = new Y.Doc();
    Y.applyUpdate(deckDoc, seedStateOf("deck", JSON.stringify(deck)) ?? new Uint8Array());
    expect(readLiveRoom(deckDoc)?.kind).toBe("deck");
    expect(HtmlDeck.parse(readLiveRoom(deckDoc)?.content)).toEqual(deck);
    const design = {
      ...blankDesign("f_home"),
      frames: [{ ...blankDesign("f_home").frames[0]!, html: "<h1>Northwind</h1>" }],
    };
    const designDoc = new Y.Doc();
    Y.applyUpdate(designDoc, seedStateOf("design", JSON.stringify(design)) ?? new Uint8Array());
    expect(readLiveRoom(designDoc)?.kind).toBe("design");
    expect(Design.parse(readLiveRoom(designDoc)?.content)).toEqual(design);
  });

  it("opens no room for content that is not the kind it claims to be", () => {
    expect(seedStateOf("spreadsheet", "{not json")).toBeNull();
    expect(seedStateOf("spreadsheet", JSON.stringify({ blocks: [] }))).toBeNull();
    expect(seedStateOf("board", JSON.stringify({ blocks: [] }))).toBeNull();
    expect(seedStateOf("presentation", JSON.stringify({ blocks: [] }))).toBeNull();
    expect(seedStateOf("deck", JSON.stringify({ blocks: [] }))).toBeNull();
    expect(seedStateOf("design", JSON.stringify({ blocks: [] }))).toBeNull();
  });
});
