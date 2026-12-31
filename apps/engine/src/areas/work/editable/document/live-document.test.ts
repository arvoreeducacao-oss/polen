import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ArtifactToolResult, documentSpec, parseEditableContent, type DocumentBlock } from "@polen/shared";
import { documentBlocksOfRoom, patchDocumentRoom, writeDocumentBlocksToRoom } from "@polen/shared/document-room";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import { ArtifactRepository } from "../../artifacts/repository.ts";
import { artifactTools } from "../../artifacts/tools.ts";
import { testEngine, type TestEngine } from "../../test/engine.ts";
import { documentKind } from "./document-kind.ts";
import type { LiveDocumentSession, LiveDocuments } from "./live-document.ts";

type Recorded = { begin: { label: string; total: number }[]; steps: number[]; ends: (string | null)[] };

type FakeRoom = {
  doc: Y.Doc;
  others: string[];
  stopAfter: number | null;
  recorded: Recorded;
  settled: { artifactId: string; version: number }[];
  opened: number;
  live: LiveDocuments;
};

function fakeRoom(): FakeRoom {
  const room: FakeRoom = {
    doc: new Y.Doc(),
    others: [],
    stopAfter: null,
    recorded: { begin: [], steps: [], ends: [] },
    settled: [],
    opened: 0,
    live: {
      open: () => {
        room.opened += 1;
        let done = 0;
        const session: LiveDocumentSession = {
          others: () => room.others,
          blocks: () => documentBlocksOfRoom(room.doc),
          write: (blocks) => patchDocumentRoom(room.doc, blocks),
          liveContent: () => null,
          writeLiveContent: () => undefined,
          begin: (label, total) => room.recorded.begin.push({ label, total }),
          step: (count) => {
            done = count;
            room.recorded.steps.push(count);
          },
          focus: () => undefined,
          stopped: () => room.stopAfter !== null && done >= room.stopAfter,
          end: (model) => {
            room.recorded.ends.push(model);
            return Promise.resolve();
          },
        };
        return Promise.resolve(session);
      },
      settled: (artifactId, version) => {
        room.settled.push({ artifactId, version });
        return Promise.resolve();
      },
    },
  };
  return room;
}

let current: TestEngine | null = null;

afterEach(async () => {
  await current?.close();
  current = null;
});

async function documentTools(live: LiveDocuments | null) {
  current = await testEngine();
  const { repository } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const tools: ToolHandler[] = [
    ...artifactTools({ artifacts, chats: repository }),
    ...documentKind.tools({
      artifacts,
      chats: repository,
      files: current.engine.services.files,
      ...(live ? { liveDocuments: live } : {}),
    }),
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
  return { run, artifacts };
}

const tracker = [
  "# Launch",
  "",
  "Notes for Northwind.",
  "",
  "| Task | Owner |",
  "| --- | --- |",
  "| Write the brief | |",
  "| Book the room | |",
  "| Send invites | |",
].join("\n");

async function createdTracker(run: (name: string, input: unknown) => Promise<{ output: string; isError: boolean }>) {
  const created = await run("create_document", { title: "Launch", content: tracker });
  const { artifactId } = ArtifactToolResult.parse(JSON.parse(created.output));
  const read = await run("read_artifact", { id: artifactId });
  const tableId = /\[([^\]]+)\] \| Task/.exec(read.output)?.[1] ?? "";
  const notesId = /\[([^\]]+)\] Notes for Northwind\./.exec(read.output)?.[1] ?? "";
  return { artifactId, tableId, notesId };
}

function textOf(block: DocumentBlock | undefined): string {
  return Array.isArray(block?.content)
    ? block.content.map((inline) => (inline.type === "text" ? inline.text : "")).join("")
    : "";
}

function ownersOf(blocks: DocumentBlock[]): string[] {
  const table = blocks.find((block) => block.type === "table")?.content;
  if (!table || Array.isArray(table)) return [];
  return table.rows.slice(1).map((row) => {
    const cell = row.cells[1];
    const content = Array.isArray(cell) ? cell : (cell?.content ?? []);
    return content.map((inline) => (inline.type === "text" ? inline.text : "")).join("");
  });
}

describe("editing a document that people have open", () => {
  it("writes each change into the live document, keeps what others wrote, and saves the result", async () => {
    const room = fakeRoom();
    const { run, artifacts } = await documentTools(room.live);
    const { artifactId, tableId, notesId } = await createdTracker(run);
    const stored = await artifacts.version(artifactId, 1);
    const parsed = parseEditableContent(documentSpec, stored?.content ?? "");
    if (!parsed.ok) throw new Error("not a document");
    writeDocumentBlocksToRoom(room.doc, parsed.content.blocks);
    const notes = documentBlocksOfRoom(room.doc).map((block) =>
      block.id.startsWith(notesId)
        ? { ...block, content: [{ type: "text" as const, text: "Notes Ada is typing", styles: {} }] }
        : block,
    );
    patchDocumentRoom(room.doc, notes);

    const edited = await run("edit_document", {
      id: artifactId,
      baseVersion: 1,
      operations: [
        { type: "set_cell", block: tableId, row: 1, column: "Owner", value: "Ada" },
        { type: "set_cell", block: tableId, row: 2, column: "Owner", value: "Bruno" },
      ],
    });

    expect(edited.isError).toBe(false);
    expect(JSON.parse(edited.output)).toMatchObject({
      version: 2,
      message: expect.stringContaining("Wrote 2 of 2 changes into the shared document"),
    });
    const live = documentBlocksOfRoom(room.doc);
    expect(ownersOf(live)).toEqual(["Ada", "Bruno", ""]);
    expect(textOf(live.find((block) => block.id.startsWith(notesId)))).toBe("Notes Ada is typing");
    expect(room.recorded).toEqual({ begin: [{ label: "Owner", total: 2 }], steps: [1, 2], ends: [null] });
    const saved = parseEditableContent(documentSpec, (await artifacts.version(artifactId, 2))?.content ?? "");
    expect(saved.ok && ownersOf(saved.content.blocks)).toEqual(["Ada", "Bruno", ""]);
    expect(saved.ok && textOf(saved.content.blocks.find((block) => block.id.startsWith(notesId)))).toBe(
      "Notes Ada is typing",
    );
    expect(room.settled).toEqual([{ artifactId, version: 2 }]);
  });

  it("refuses to rewrite the whole document while someone else is in it", async () => {
    const room = fakeRoom();
    room.others = ["Ada Lovelace", "Bruno Tavares"];
    const { run, artifacts } = await documentTools(room.live);
    const { artifactId } = await createdTracker(run);
    writeDocumentBlocksToRoom(room.doc, []);
    const edited = await run("edit_document", {
      id: artifactId,
      operations: [{ type: "replace_all", markdown: "# Something else" }],
    });
    expect(edited.isError).toBe(true);
    expect(edited.output).toContain("Ada Lovelace and Bruno Tavares are in the document now");
    expect((await artifacts.get(artifactId))?.latestVersion).toBe(1);
    expect(room.recorded.begin).toEqual([]);
  });

  it("stops between changes when someone presses Stop and keeps what was already written", async () => {
    const room = fakeRoom();
    room.stopAfter = 1;
    const { run } = await documentTools(room.live);
    const { artifactId, tableId } = await createdTracker(run);
    const { artifacts } = { artifacts: new ArtifactRepository(current!.engine.database.db) };
    const stored = parseEditableContent(documentSpec, (await artifacts.version(artifactId, 1))?.content ?? "");
    if (!stored.ok) throw new Error("not a document");
    writeDocumentBlocksToRoom(room.doc, stored.content.blocks);
    const edited = await run("edit_document", {
      id: artifactId,
      operations: [
        { type: "set_cell", block: tableId, row: 1, column: "Owner", value: "Ada" },
        { type: "set_cell", block: tableId, row: 2, column: "Owner", value: "Bruno" },
        { type: "set_cell", block: tableId, row: 3, column: "Owner", value: "Caio" },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(JSON.parse(edited.output).message).toContain("Wrote 1 of 3 changes");
    expect(JSON.parse(edited.output).message).toContain("pressed Stop");
    expect(ownersOf(documentBlocksOfRoom(room.doc))).toEqual(["Ada", "", ""]);
    expect(room.recorded.ends).toHaveLength(1);
  });

  it("keeps the changes before one that fails and says which one to send again", async () => {
    const room = fakeRoom();
    const { run } = await documentTools(room.live);
    const { artifactId, tableId } = await createdTracker(run);
    const artifacts = new ArtifactRepository(current!.engine.database.db);
    const stored = parseEditableContent(documentSpec, (await artifacts.version(artifactId, 1))?.content ?? "");
    if (!stored.ok) throw new Error("not a document");
    writeDocumentBlocksToRoom(room.doc, stored.content.blocks);
    const edited = await run("edit_document", {
      id: artifactId,
      operations: [
        { type: "set_cell", block: tableId, row: 1, column: "Owner", value: "Ada" },
        { type: "replace", block: "gone0001", markdown: "Nothing" },
      ],
    });
    expect(edited.isError).toBe(false);
    const message = JSON.parse(edited.output).message as string;
    expect(message).toContain("Wrote 1 of 2 changes");
    expect(message).toContain("Operation 2 failed: there is no block gone0001");
    expect(ownersOf(documentBlocksOfRoom(room.doc))).toEqual(["Ada", "", ""]);
  });

  it("edits the copy as before when the document has no live room", async () => {
    const { run, artifacts } = await documentTools({
      open: () => Promise.resolve(null),
      settled: () => Promise.reject(new Error("not live")),
    });
    const { artifactId, notesId } = await createdTracker(run);
    const edited = await run("edit_document", {
      id: artifactId,
      baseVersion: 1,
      operations: [{ type: "replace", block: notesId, markdown: "Notes for the launch." }],
    });
    expect(JSON.parse(edited.output)).toMatchObject({ version: 2, message: "Saved as version 2. Changed 1 block." });
    expect((await artifacts.get(artifactId))?.latestVersion).toBe(2);
  });
});
