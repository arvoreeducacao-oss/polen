import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ArtifactToolResult, editableArtifactKinds, editableKindSpecs, type EditableKindSpec } from "@polen/shared";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { ArtifactRepository } from "../artifacts/repository.ts";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { checkEditableFiles, conversationImageFile } from "./files.ts";
import { defineEditableKind, type EditOutcome } from "./kind-module.ts";
import { brand } from "@polen/shared/brand";

const BoardContent = z.object({ schemaVersion: z.literal(1), images: z.array(z.string().max(64)).max(20) }).strict();
type BoardContent = z.infer<typeof BoardContent>;
const board = (...images: string[]) => JSON.stringify({ schemaVersion: 1, images });
const pixel = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);

const boardSpec: EditableKindSpec<BoardContent> = {
  kind: "board",
  content: BoardContent,
  empty: () => ({ schemaVersion: 1, images: [] }),
  searchText: () => "",
  files: {
    ids: (content) => content.images,
    rename: (content, renamed) => ({ ...content, images: content.images.map((id) => renamed.get(id) ?? id) }),
  },
};

const ImageOperation = z.object({ artifact: z.string() });

const boardKind = defineEditableKind({
  spec: boardSpec,
  noun: "board",
  instructions: "Boards hold images.",
  createInput: z.object({ images: z.array(z.string()) }),
  operation: ImageOperation,
  create: (input) => ({ schemaVersion: 1 as const, images: input.images }),
  apply: async (content, operations, context): Promise<EditOutcome<BoardContent>> => {
    const images = [...content.images];
    for (const operation of operations) {
      const fileId = await context.imageFile(operation.artifact);
      if (!fileId) return { ok: false, message: `No image ${operation.artifact} in this conversation.` };
      images.push(fileId);
    }
    return { ok: true, content: { schemaVersion: 1, images }, summary: "" };
  },
  modelView: (content) => content.images.join("\n"),
});

let current: TestEngine | null = null;
const registeredSpecs = { ...editableKindSpecs };

beforeEach(() => {
  editableKindSpecs.board = boardSpec;
});

afterEach(() => {
  current?.close();
  current = null;
  for (const kind of editableArtifactKinds) delete editableKindSpecs[kind];
  Object.assign(editableKindSpecs, registeredSpecs);
});

async function setup() {
  current = await testEngine();
  const { engine } = current;
  const files = engine.services.files;
  const artifacts = new ArtifactRepository(engine.database.db);
  const chats = engine.services.repository;
  const conversation = await chats.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
  const other = await chats.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
  const png = await files.save({ name: "map.png", mime: "image/png", bytes: pixel });
  const svg = await files.save({ name: "logo.svg", mime: "image/svg+xml", bytes: new TextEncoder().encode("<svg/>") });
  const generated = async (conversationId: string) => {
    const file = await files.save({ name: "sunset.png", mime: "image/png", bytes: pixel, origin: "generated" });
    return artifacts.create({
      conversationId,
      projectId: null,
      title: "Sunset",
      kind: "image",
      language: null,
      content: "a sunset over the bay",
      fileId: file.id,
    });
  };
  const tools: ToolHandler[] = boardKind.tools({ artifacts, chats, files });
  const run = (name: string, input: unknown) => {
    const tool = tools.find((candidate) => candidate.definition.name === name);
    if (!tool) throw new Error(name);
    return tool.run(input, { conversationId: conversation.id, signal: new AbortController().signal });
  };
  return { ...current, files, artifacts, conversation, other, png, svg, generated, run };
}

describe("images in editable artifacts", () => {
  it("accepts only PNG, JPEG, GIF and WebP files that Pólen stores", async () => {
    const { files, png, svg } = await setup();
    expect(await checkEditableFiles(files, "board", board(png.id), null)).toEqual({ ok: true });
    for (const id of [svg.id, "file_0000000000000000", "../etc/passwd"]) {
      expect(await checkEditableFiles(files, "board", board(id), null)).toEqual({
        ok: false,
        message: `The file ${id} is not a PNG, JPEG, GIF or WebP image stored in ${brand.name}.`,
      });
    }
  });

  it("does not block an edit on an image the previous version already had", async () => {
    const { files, png } = await setup();
    const previous = board("file_0000000000000000");
    expect(await checkEditableFiles(files, "board", board("file_0000000000000000", png.id), previous)).toEqual({
      ok: true,
    });
  });

  it("resolves only image artifacts of the same conversation", async () => {
    const { artifacts, conversation, other, generated } = await setup();
    const mine = await generated(conversation.id);
    const theirs = await generated(other.id);
    const version = await artifacts.version(mine.id, 1);
    expect(await conversationImageFile(artifacts, conversation.id, mine.id)).toBe(version?.fileId);
    expect(await conversationImageFile(artifacts, conversation.id, theirs.id)).toBeNull();
    expect(await conversationImageFile(artifacts, conversation.id, "art_missing")).toBeNull();
  });

  it("lets the AI place a generated image and refuses a file id it made up", async () => {
    const { run, conversation, generated, artifacts } = await setup();
    const refused = await run("create_board", { title: "Moodboard", content: { images: ["file_0000000000000000"] } });
    expect(refused).toMatchObject({ isError: true, output: expect.stringContaining("not a PNG, JPEG, GIF or WebP") });
    const created = await run("create_board", { title: "Moodboard", content: { images: [] } });
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(created.output));
    const sunset = await generated(conversation.id);
    const edited = await run("edit_board", { id: artifactId, operations: [{ artifact: sunset.id }] });
    expect(edited.isError).toBe(false);
    const stored = await artifacts.version(artifactId, 2);
    const fileId = (await artifacts.version(sunset.id, 1))?.fileId;
    expect(JSON.parse(stored?.content ?? "")).toEqual({ schemaVersion: 1, images: [fileId] });
  });

  it("refuses a draft that points at a file that is not an image Pólen stores", async () => {
    const { send, artifacts, conversation, png, svg } = await setup();
    const artifact = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Moodboard",
      kind: "board",
      language: null,
      content: board(),
    });
    const draft = (content: string) => send(`/api/artifacts/${artifact.id}/draft`, "PUT", { baseVersion: 1, content });
    expect(await (await draft(board(svg.id))).json()).toEqual({ error: "invalid_image" });
    expect((await draft(board(png.id))).status).toBe(200);
  });
});
