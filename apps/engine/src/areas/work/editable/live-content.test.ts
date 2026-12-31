import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ArtifactToolResult, HtmlDeck, deckSpec, parseEditableContent } from "@polen/shared";
import { readLiveRoom, writeLiveRoom } from "@polen/shared/live-room";
import { SpreadsheetOp, Workbook } from "@polen/shared/spreadsheet";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { ArtifactRepository } from "../artifacts/repository.ts";
import { artifactTools } from "../artifacts/tools.ts";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { deckKind } from "./deck/deck-kind.ts";
import type { LiveDocumentSession, LiveDocuments, LiveFocus } from "./document/live-document.ts";
import { spreadsheetLiveFocus, spreadsheetLiveLabel } from "./spreadsheet/kind.ts";

type FakeRoom = {
  doc: Y.Doc;
  others: string[];
  readable: boolean;
  stopAfter: number | null;
  afterFirstWrite: (() => void) | null;
  reads: number;
  onRead: ((read: number) => void) | null;
  begun: { label: string; total: number }[];
  steps: number[];
  focuses: (LiveFocus | null)[];
  ends: (string | null)[];
  live: LiveDocuments;
};

function fakeRoom(): FakeRoom {
  const room: FakeRoom = {
    doc: new Y.Doc(),
    others: [],
    readable: true,
    stopAfter: null,
    afterFirstWrite: null,
    reads: 0,
    onRead: null,
    begun: [],
    steps: [],
    focuses: [],
    ends: [],
    live: {
      open: () => {
        let done = 0;
        const session: LiveDocumentSession = {
          others: () => room.others,
          blocks: () => [],
          write: () => ({ blocks: 0, cells: 0 }),
          liveContent: () => {
            room.reads += 1;
            room.onRead?.(room.reads);
            return room.readable ? readLiveRoom(room.doc) : null;
          },
          writeLiveContent: (kind, content) => {
            writeLiveRoom(room.doc, kind, content);
            room.afterFirstWrite?.();
            room.afterFirstWrite = null;
          },
          begin: (label, total) => room.begun.push({ label, total }),
          step: (count) => {
            done = count;
            room.steps.push(count);
          },
          focus: (focus) => room.focuses.push(focus),
          stopped: () => room.stopAfter !== null && done >= room.stopAfter,
          end: (model) => {
            room.ends.push(model);
            return Promise.resolve();
          },
        };
        return Promise.resolve(session);
      },
      settled: () => Promise.resolve(),
    },
  };
  return room;
}

let current: TestEngine | null = null;

afterEach(async () => {
  await current?.close();
  current = null;
});

const kickoff = {
  css: ".moss-slide{background:#0e1a14;color:#f3f5f0}",
  slides: [
    { html: "<h1>What we close by September 30</h1>" },
    { html: "<h1>Three plays</h1>", notes: "One click per play." },
  ],
};

async function openDeck(room: FakeRoom) {
  current = await testEngine();
  const { repository, files } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const tools: ToolHandler[] = [
    ...artifactTools({ artifacts, chats: repository }),
    ...deckKind.tools({ artifacts, chats: repository, files, liveDocuments: room.live }),
  ];
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const run = (name: string, input: unknown) => {
    const tool = tools.find((candidate) => candidate.definition.name === name);
    if (!tool) throw new Error(name);
    return tool.run(input, { conversationId: conversation.id, signal: new AbortController().signal });
  };
  const created = await run("create_deck", { title: "Q3 kickoff", content: kickoff });
  const { artifactId } = ArtifactToolResult.parse(JSON.parse(created.output));
  const stored = async (version: number) => {
    const parsed = parseEditableContent(deckSpec, (await artifacts.version(artifactId, version))?.content ?? "");
    if (!parsed.ok) throw new Error(parsed.message);
    return parsed.content;
  };
  writeLiveRoom(room.doc, "deck", await stored(1));
  return { run, artifactId, stored, artifacts };
}

function roomDeck(room: FakeRoom): HtmlDeck {
  return HtmlDeck.parse(readLiveRoom(room.doc)?.content);
}

describe("editing a file that people have open live", () => {
  it("writes each change into the open deck, keeps what someone else changed, and saves the result", async () => {
    const room = fakeRoom();
    room.others = ["Grace Hopper"];
    const { run, artifactId, stored } = await openDeck(room);
    const before = roomDeck(room);
    writeLiveRoom(room.doc, "deck", {
      ...before,
      slides: before.slides.map((slide, at) => (at === 1 ? { ...slide, notes: "Pause after each play." } : slide)),
    });
    const edited = await run("edit_deck", {
      id: artifactId,
      baseVersion: 1,
      operations: [
        { op: "replace_in_slide", index: 1, find: "What we close", replace: "What we will close" },
        { op: "insert_slide", html: "<h1>Next steps</h1>" },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(edited.output).toContain(
      "Wrote 2 of 2 changes into the shared HTML presentation while it was open with Grace Hopper. 2 changes applied.",
    );
    const shared = roomDeck(room);
    expect(shared.slides.map((slide) => slide.html)).toEqual([
      "<h1>What we will close by September 30</h1>",
      "<h1>Three plays</h1>",
      "<h1>Next steps</h1>",
    ]);
    expect(shared.slides[1]?.notes).toBe("Pause after each play.");
    expect(await stored(2)).toEqual(shared);
    expect(room.begun).toEqual([{ label: "", total: 2 }]);
    expect(room.steps).toEqual([1, 2]);
    expect(room.focuses).toEqual([
      { slide: { slideId: shared.slides[0]?.id, selected: [] } },
      { slide: { slideId: shared.slides[2]?.id, selected: [] } },
    ]);
    expect(room.ends).toHaveLength(1);
  });

  it("stops writing when someone presses Stop, and tells the model what is already in", async () => {
    const room = fakeRoom();
    room.stopAfter = 1;
    const { run, artifactId } = await openDeck(room);
    const edited = await run("edit_deck", {
      id: artifactId,
      operations: [
        { op: "insert_slide", html: "<h1>Pricing</h1>" },
        { op: "insert_slide", html: "<h1>Next steps</h1>" },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(edited.output).toContain("Wrote 1 of 2 changes");
    expect(edited.output).toContain("pressed Stop");
    expect(roomDeck(room).slides).toHaveLength(3);
  });

  it("makes the change again on the latest deck when someone changes it while the change is being made", async () => {
    const room = fakeRoom();
    const { run, artifactId } = await openDeck(room);
    room.onRead = (read) => {
      if (read !== 3) return;
      const shared = roomDeck(room);
      writeLiveRoom(room.doc, "deck", {
        ...shared,
        slides: shared.slides.map((slide, at) => (at === 0 ? { ...slide, notes: "Open with the number." } : slide)),
      });
    };
    const edited = await run("edit_deck", {
      id: artifactId,
      operations: [{ op: "insert_slide", html: "<h1>Next steps</h1>" }],
    });
    expect(edited.isError).toBe(false);
    const shared = roomDeck(room);
    expect(shared.slides.map((slide) => slide.html)).toEqual([
      "<h1>What we close by September 30</h1>",
      "<h1>Three plays</h1>",
      "<h1>Next steps</h1>",
    ]);
    expect(shared.slides[0]?.notes).toBe("Open with the number.");
    expect(room.reads).toBeGreaterThan(4);
  });

  it("saves nothing when someone presses Stop before the first change is written", async () => {
    const room = fakeRoom();
    room.stopAfter = 0;
    const { run, artifactId, artifacts } = await openDeck(room);
    const edited = await run("edit_deck", {
      id: artifactId,
      operations: [{ op: "insert_slide", html: "<h1>Pricing</h1>" }],
    });
    expect(edited.isError).toBe(true);
    expect(edited.output).toContain("pressed Stop before any change was written");
    expect(edited.output).not.toContain("call edit_deck again");
    expect(roomDeck(room).slides).toHaveLength(2);
    expect((await artifacts.get(artifactId))?.latestVersion).toBe(1);
    room.stopAfter = null;
    room.reads = 0;
    room.onRead = (read) => {
      if (read === 2) room.stopAfter = 0;
    };
    const during = await run("edit_deck", {
      id: artifactId,
      operations: [{ op: "insert_slide", html: "<h1>Pricing</h1>" }],
    });
    expect(during.output).toContain("pressed Stop before any change was written");
    expect(roomDeck(room).slides).toHaveLength(2);
  });

  it("writes nothing when a change does not fit, and keeps what was written when someone else's change breaks the next", async () => {
    const room = fakeRoom();
    const { run, artifactId } = await openDeck(room);
    const refused = await run("edit_deck", {
      id: artifactId,
      operations: [
        { op: "insert_slide", html: "<h1>Pricing</h1>" },
        { op: "delete_slide", index: 9 },
      ],
    });
    expect(refused.isError).toBe(true);
    expect(refused.output).toContain("There is no slide 9");
    expect(roomDeck(room).slides).toHaveLength(2);
    expect(room.begun).toHaveLength(0);
    expect(room.ends).toHaveLength(1);
    room.afterFirstWrite = () => {
      const shared = roomDeck(room);
      writeLiveRoom(room.doc, "deck", {
        ...shared,
        slides: shared.slides.map((slide, at) => (at === 1 ? { ...slide, html: "<h1>Two plays</h1>" } : slide)),
      });
    };
    const partly = await run("edit_deck", {
      id: artifactId,
      operations: [
        { op: "insert_slide", html: "<h1>Pricing</h1>" },
        { op: "replace_in_slide", index: 2, find: "Three plays", replace: "Four plays" },
      ],
    });
    expect(partly.isError).toBe(false);
    expect(partly.output).toContain("Wrote 1 of 2 changes");
    expect(partly.output).toContain("Operation 2 failed:");
    expect(roomDeck(room).slides.map((slide) => slide.html)).toEqual([
      "<h1>What we close by September 30</h1>",
      "<h1>Two plays</h1>",
      "<h1>Pricing</h1>",
    ]);
  });

  it("refuses to write when the open file cannot be read, without touching it", async () => {
    const room = fakeRoom();
    const { run, artifactId } = await openDeck(room);
    room.readable = false;
    const refused = await run("edit_deck", {
      id: artifactId,
      operations: [{ op: "insert_slide", html: "<h1>Pricing</h1>" }],
    });
    expect(refused.isError).toBe(true);
    expect(refused.output).toContain("could not be read right now");
    expect(room.begun).toHaveLength(0);
    expect(room.ends).toHaveLength(1);
  });

  it("names the column the model is filling in a spreadsheet", () => {
    const workbook = Workbook.parse({
      schemaVersion: 1,
      sheets: [{ id: "sheet-1", name: "Projection", cells: { G1: { value: "With contract" } } }],
    });
    const fill = (range: string, values: number[][]) => SpreadsheetOp.parse({ op: "set_range", range, values });
    expect(spreadsheetLiveLabel(workbook, [fill("G2", [[412], [198]]), fill("G4:G5", [[151], [137]])])).toBe(
      "With contract",
    );
    expect(spreadsheetLiveLabel(workbook, [fill("G2", [[412, 1]])])).toBe("");
    expect(spreadsheetLiveLabel(workbook, [fill("G2", [[412]]), fill("H2", [[1]])])).toBe("");
    expect(spreadsheetLiveLabel(workbook, [fill("F2", [[1]])])).toBe("");
  });

  it("points at the last cell each spreadsheet change wrote", () => {
    const workbook = Workbook.parse({
      schemaVersion: 1,
      sheets: [
        { id: "sheet-1", name: "Projection", cells: {} },
        { id: "sheet-2", name: "Sources", cells: {} },
      ],
    });
    const focusOf = (operation: unknown) => spreadsheetLiveFocus(workbook, SpreadsheetOp.parse(operation));
    expect(focusOf({ op: "set_range", range: "G2", values: [[412], [198]] })).toEqual({
      cell: { sheetId: "sheet-1", row: 2, column: 6 },
    });
    expect(focusOf({ op: "set_range", sheet: "Sources", range: "A1:B1", values: [["Source", "Year"]] })).toEqual({
      cell: { sheetId: "sheet-2", row: 0, column: 1 },
    });
    expect(focusOf({ op: "clear_range", range: "Sources!B3:C4" })).toEqual({
      cell: { sheetId: "sheet-2", row: 2, column: 1 },
    });
    expect(focusOf({ op: "set_range", range: "A2", values: [["Ohio", 276, 31], ["Iowa"]] })).toEqual({
      cell: { sheetId: "sheet-1", row: 2, column: 0 },
    });
    expect(focusOf({ op: "set_range", range: "A2", values: [["Ohio", 276], []] })).toEqual({
      cell: { sheetId: "sheet-1", row: 1, column: 1 },
    });
    expect(focusOf({ op: "resize_columns", columns: "A:B", width: 120 })).toBeNull();
    expect(focusOf({ op: "clear_range", sheet: "Missing", range: "A1" })).toBeNull();
  });
});
