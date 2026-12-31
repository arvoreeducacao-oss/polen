import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ArtifactToolResult, type EditableKindSpec } from "@polen/shared";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { ArtifactRepository } from "../artifacts/repository.ts";
import { artifactTools } from "../artifacts/tools.ts";
import { defineEditableKind, type EditableKindModule } from "./kind-module.ts";
import { editableKinds } from "./registry.ts";
import { brand } from "@polen/shared/brand";

const NoteContent = z
  .object({ schemaVersion: z.literal(1), lines: z.array(z.string().min(1).max(200)).max(20) })
  .strict();
type NoteContent = z.infer<typeof NoteContent>;

const NoteOperation = z.discriminatedUnion("op", [
  z.object({ op: z.literal("append"), text: z.string().min(1).max(200) }),
  z.object({ op: z.literal("remove"), index: z.number().int().min(0) }),
]);
type NoteOperation = z.infer<typeof NoteOperation>;

const noteSpec: EditableKindSpec<NoteContent> = {
  kind: "document",
  content: NoteContent,
  empty: () => ({ schemaVersion: 1, lines: [] }),
  searchText: (content) => content.lines.join("\n"),
};

const noteModule: EditableKindModule<NoteContent, { lines: string[] }, NoteOperation> = {
  spec: noteSpec,
  noun: "note",
  instructions: "Notes are lists of short lines.",
  createInput: z.object({ lines: z.array(z.string()) }),
  operation: NoteOperation,
  create: (input) => ({ schemaVersion: 1, lines: input.lines }),
  apply: (content, operations) => {
    const lines = [...content.lines];
    for (const operation of operations) {
      if (operation.op === "append") lines.push(operation.text);
      else if (operation.index >= lines.length) return { ok: false, message: `There is no line ${operation.index}.` };
      else lines.splice(operation.index, 1);
    }
    return { ok: true, content: { schemaVersion: 1, lines }, summary: `${operations.length} change(s).` };
  },
  modelView: (content) => content.lines.map((line, index) => `${index}: ${line}`).join("\n"),
};

let current: TestEngine | null = null;
const registeredKinds = [...editableKinds];

afterEach(() => {
  current?.close();
  current = null;
  editableKinds.splice(0, editableKinds.length, ...registeredKinds);
});

async function setup() {
  current = await testEngine();
  const { repository } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const entry = defineEditableKind(noteModule);
  editableKinds.splice(0, editableKinds.length, entry);
  const tools: ToolHandler[] = [
    ...artifactTools({ artifacts, chats: repository }),
    ...entry.tools({ artifacts, chats: repository, files: current.engine.services.files }),
  ];
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const other = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
  const run = (name: string, input: unknown, conversationId = conversation.id) => {
    const tool = tools.find((candidate) => candidate.definition.name === name);
    if (!tool) throw new Error(name);
    return tool.run(input, { conversationId, signal: new AbortController().signal });
  };
  return { artifacts, entry, run, conversation, other };
}

async function createNote(run: Awaited<ReturnType<typeof setup>>["run"]) {
  const created = await run("create_document", { title: "Kickoff notes", content: { lines: ["Goals", "Plays"] } });
  expect(created.isError).toBe(false);
  return ArtifactToolResult.parse(JSON.parse(created.output));
}

describe("defineEditableKind", () => {
  it("names the tools after the kind and nests the kind's input under content", async () => {
    const { entry } = await setup();
    const names = entry.tools({} as never).map((tool) => tool.definition.name);
    expect(names).toEqual(["create_document", "edit_document"]);
    const create = entry.tools({} as never)[0];
    expect(create?.definition.inputSchema).toMatchObject({ required: ["title", "content"] });
  });

  it("creates the artifact with the stored JSON and a card for the panel", async () => {
    const { artifacts, run } = await setup();
    const created = await run("create_document", { title: "Kickoff notes", content: { lines: ["Goals"] } });
    expect(created.parts).toEqual([
      expect.objectContaining({ type: "artifact", kind: "document", title: "Kickoff notes", version: 1 }),
    ]);
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(created.output));
    const stored = await artifacts.version(artifactId, 1);
    expect(JSON.parse(stored?.content ?? "")).toEqual({ schemaVersion: 1, lines: ["Goals"] });
  });

  it("applies every operation as one new version", async () => {
    const { artifacts, run } = await setup();
    const note = await createNote(run);
    const edited = await run("edit_document", {
      id: note.artifactId,
      baseVersion: 1,
      operations: [
        { op: "append", text: "Owners" },
        { op: "remove", index: 0 },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(JSON.parse(edited.output)).toMatchObject({ version: 2, message: "Saved as version 2. 2 change(s)." });
    const stored = await artifacts.version(note.artifactId, 2);
    expect(JSON.parse(stored?.content ?? "")).toEqual({ schemaVersion: 1, lines: ["Plays", "Owners"] });
  });

  it("refuses an edit based on an old version, so the person's own changes are never overwritten", async () => {
    const { artifacts, run } = await setup();
    const note = await createNote(run);
    await artifacts.addVersion(note.artifactId, { content: JSON.stringify({ schemaVersion: 1, lines: ["Mine"] }) });
    const stale = await run("edit_document", {
      id: note.artifactId,
      baseVersion: 1,
      operations: [{ op: "append", text: "Late" }],
    });
    expect(stale).toEqual({
      output:
        "The note changed after version 1; it is at version 2 now. Call edit_document again with baseVersion 2 and operations that fit this version.\n\nThe note as it is now, version 2:\n0: Mine",
      isError: true,
    });
  });

  it("commits the person's pending draft before the AI edits, so their typing is kept and the AI is told", async () => {
    const { artifacts, run } = await setup();
    const note = await createNote(run);
    await artifacts.saveDraft(note.artifactId, {
      baseVersion: 1,
      content: JSON.stringify({ schemaVersion: 1, lines: ["Goals", "Plays", "Typed by Iara"] }),
    });
    const stale = await run("edit_document", {
      id: note.artifactId,
      baseVersion: 1,
      operations: [{ op: "append", text: "Owners" }],
    });
    expect(stale.isError).toBe(true);
    expect(stale.output).toContain("it is at version 2 now");
    expect((await artifacts.version(note.artifactId, 2))?.author).toEqual({ type: "person" });
    const edited = await run("edit_document", { id: note.artifactId, operations: [{ op: "append", text: "Owners" }] });
    expect(edited.isError).toBe(false);
    const stored = await artifacts.version(note.artifactId, 3);
    expect(JSON.parse(stored?.content ?? "")).toEqual({
      schemaVersion: 1,
      lines: ["Goals", "Plays", "Typed by Iara", "Owners"],
    });
  });

  it("records the model of the turn as the author of what the AI makes", async () => {
    const { artifacts, run, conversation } = await setup();
    await current?.engine.services.repository.insertMessage({
      conversationId: conversation.id,
      seq: 1,
      role: "assistant",
      parts: [],
      status: "streaming",
      model: { connectionId: "con_1", modelId: "gpt-5.5" },
      modelLabel: "GPT-5.5",
      connectionLabel: "Northwind",
      compareGroup: null,
    });
    const note = await createNote(run);
    await run("edit_document", { id: note.artifactId, operations: [{ op: "append", text: "Owners" }] });
    expect((await artifacts.versions(note.artifactId)).map((version) => version.author)).toEqual([
      { type: "ai", model: "GPT-5.5" },
      { type: "ai", model: "GPT-5.5" },
    ]);
  });

  it("explains a failed operation, a wrong shape and an artifact from another chat", async () => {
    const { run, other } = await setup();
    const note = await createNote(run);
    expect(await run("edit_document", { id: note.artifactId, operations: [{ op: "remove", index: 9 }] })).toEqual({
      output:
        "There is no line 9. Nothing was changed. Fix that operation and call edit_document again with all the operations.\n\nThe note as it is now, version 1:\n0: Goals\n1: Plays",
      isError: true,
    });
    const tooMany = await run("edit_document", {
      id: note.artifactId,
      operations: Array.from({ length: 30 }, () => ({ op: "append", text: "more" })),
    });
    expect(tooMany).toEqual({ output: "The note came out in the wrong shape. Try again.", isError: true });
    expect(
      await run("edit_document", { id: note.artifactId, operations: [{ op: "append", text: "x" }] }, other.id),
    ).toEqual({
      output: "There is no note in this conversation yet. Create one with create_document.",
      isError: true,
    });
    expect(await run("edit_document", { id: "art_wrong", operations: [{ op: "append", text: "x" }] })).toEqual({
      output: `No note with the id art_wrong in this conversation. Use one of these ids: ${note.artifactId} "Kickoff notes" (version 1).`,
      isError: true,
    });
    expect((await run("edit_document", { id: note.artifactId, operations: [] })).isError).toBe(true);
  });

  it("tells the model exactly what was wrong with its input", async () => {
    const { run } = await setup();
    const note = await createNote(run);
    const asText = await run("edit_document", {
      id: note.artifactId,
      operations: JSON.stringify([{ op: "append", text: "Owners" }]),
    });
    expect(asText.isError).toBe(false);
    const missing = await run("edit_document", { id: note.artifactId, operations: [{ op: "append", content: "x" }] });
    expect(missing.output).toContain(
      "operations.0.text is missing; it must be a string. That object has: op, content.",
    );
    expect(missing.output).toContain("Fix the input and call the tool again.");
    const broken = await run("edit_document", { id: note.artifactId, operations: "[{not json" });
    expect(broken.output).toContain("operations must be a JSON array, not a string that holds JSON.");
  });

  it("reads the artifact through the kind's view", async () => {
    const { run } = await setup();
    const note = await createNote(run);
    const read = await run("read_artifact", { id: note.artifactId });
    expect(read).toEqual({
      output: '"Kickoff notes" (document, version 1 of 1)\n\n0: Goals\n1: Plays',
      isError: false,
    });
  });
});

describe("the general artifact tools and editable kinds", () => {
  it("does not create editable kinds as raw text", async () => {
    const { run } = await setup();
    const created = await run("create_artifact", { title: "Raw", kind: "document", content: "{}" });
    expect(created.isError).toBe(true);
  });

  it("points update_artifact to the kind's own edit tool", async () => {
    const { run } = await setup();
    const note = await createNote(run);
    expect(await run("update_artifact", { id: note.artifactId, content: "{}" })).toEqual({
      output: '"Kickoff notes" is a document. Change it with edit_document.',
      isError: true,
    });
  });

  it("says when this Pólen cannot read a kind yet", async () => {
    const { artifacts, run, conversation } = await setup();
    const deck = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Q3 deck",
      kind: "presentation",
      language: null,
      content: JSON.stringify({ schemaVersion: 1 }),
    });
    expect(await run("read_artifact", { id: deck.id })).toEqual({
      output: `"Q3 deck" (presentation) cannot be read in this version of ${brand.name}.`,
      isError: true,
    });
  });
});
