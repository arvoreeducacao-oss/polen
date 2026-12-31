import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  editableArtifactKinds,
  editableKindSpecs,
  type ArtifactDraft,
  type ArtifactSummary,
  type ArtifactVersionInfo,
} from "@polen/shared";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { turnAuthor } from "./author.ts";
import { ArtifactRepository } from "./repository.ts";

const BoardContent = z.object({ schemaVersion: z.literal(1), notes: z.array(z.string().max(80)).max(20) }).strict();
const board = (...notes: string[]) => JSON.stringify({ schemaVersion: 1, notes });

let current: TestEngine | null = null;

const registeredSpecs = { ...editableKindSpecs };

afterEach(() => {
  current?.close();
  current = null;
  for (const kind of editableArtifactKinds) delete editableKindSpecs[kind];
  Object.assign(editableKindSpecs, registeredSpecs);
});

async function setup() {
  current = await testEngine();
  editableKindSpecs.board = {
    kind: "board",
    content: BoardContent,
    empty: () => ({ schemaVersion: 1, notes: [] }),
    searchText: (content: z.infer<typeof BoardContent>) => content.notes.join(" "),
  };
  const { repository } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const artifact = await artifacts.create({
    conversationId: conversation.id,
    projectId: null,
    title: "Onboarding flow",
    kind: "board",
    language: null,
    content: board("Kickoff"),
    author: { type: "ai", model: "Sonnet 5.5" },
  });
  return { ...current, artifacts, artifact, conversation, repository };
}

describe("artifact drafts", () => {
  it("keeps the person's typing as a draft until it is committed as their version", async () => {
    const { send, get, artifacts, artifact } = await setup();
    const saved = await send(`/api/artifacts/${artifact.id}/draft`, "PUT", {
      baseVersion: 1,
      content: board("Kickoff", "Training"),
    });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { draft: ArtifactDraft }).draft).toMatchObject({ baseVersion: 1 });
    expect((await artifacts.get(artifact.id))?.latestVersion).toBe(1);
    const read = (await (await get(`/api/artifacts/${artifact.id}/draft`)).json()) as { draft: ArtifactDraft | null };
    expect(read.draft?.content).toBe(board("Kickoff", "Training"));

    const committed = await send(`/api/artifacts/${artifact.id}/draft/commit`, "POST");
    expect(committed.status).toBe(200);
    expect(((await committed.json()) as { artifact: ArtifactSummary }).artifact.latestVersion).toBe(2);
    const versions = (await (await get(`/api/artifacts/${artifact.id}`)).json()) as { versions: ArtifactVersionInfo[] };
    expect(versions.versions.map((version) => [version.version, version.author])).toEqual([
      [2, { type: "person" }],
      [1, { type: "ai", model: "Sonnet 5.5" }],
    ]);
    expect(await artifacts.draft(artifact.id)).toBeNull();
  });

  it("refuses a draft based on an older version and content in the wrong shape", async () => {
    const { send, artifacts, artifact } = await setup();
    await artifacts.addVersion(artifact.id, { content: board("Moss changed it"), author: { type: "ai", model: "x" } });
    const stale = await send(`/api/artifacts/${artifact.id}/draft`, "PUT", { baseVersion: 1, content: board("Mine") });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "version_conflict", latestVersion: 2 });
    const wrong = await send(`/api/artifacts/${artifact.id}/draft`, "PUT", { baseVersion: 2, content: "{}" });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: "invalid_content" });
  });

  it("refuses drafts for kinds that are not editable or have no spec in this build", async () => {
    const { send, artifacts, conversation } = await setup();
    const page = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Landing",
      kind: "html",
      language: null,
      content: "<h1>Hi</h1>",
    });
    expect(
      await (await send(`/api/artifacts/${page.id}/draft`, "PUT", { baseVersion: 1, content: "<h1>Hey</h1>" })).json(),
    ).toEqual({ error: "not_editable" });
    delete editableKindSpecs.presentation;
    const deck = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Deck",
      kind: "presentation",
      language: null,
      content: "{}",
    });
    expect(
      await (await send(`/api/artifacts/${deck.id}/draft`, "PUT", { baseVersion: 1, content: "{}" })).json(),
    ).toEqual({ error: "unsupported_kind" });
  });

  it("does not make a version when the draft is the same as the latest one, and discards on request", async () => {
    const { send, artifacts, artifact } = await setup();
    await artifacts.saveDraft(artifact.id, { baseVersion: 1, content: board("Kickoff") });
    expect((await artifacts.commitDraft(artifact.id)).ok).toBe(true);
    expect((await artifacts.get(artifact.id))?.latestVersion).toBe(1);
    await artifacts.saveDraft(artifact.id, { baseVersion: 1, content: board("Typed by mistake") });
    expect((await send(`/api/artifacts/${artifact.id}/draft`, "DELETE")).status).toBe(200);
    expect(await artifacts.draft(artifact.id)).toBeNull();
    expect(await artifacts.commitDraft(artifact.id)).toEqual({ ok: false, reason: "no_draft" });
  });

  it("commits every draft of a conversation before the AI's turn", async () => {
    const { artifacts, artifact, conversation } = await setup();
    await artifacts.saveDraft(artifact.id, { baseVersion: 1, content: board("Kickoff", "Go live") });
    await artifacts.commitDrafts(conversation.id);
    const latest = await artifacts.version(artifact.id, 2);
    expect(latest?.content).toBe(board("Kickoff", "Go live"));
    expect(latest?.author).toEqual({ type: "person" });
  });

  it("keeps a restore as the person's version", async () => {
    const { send, artifacts, artifact } = await setup();
    await artifacts.addVersion(artifact.id, { content: board("Second"), author: { type: "ai", model: "x" } });
    expect((await send(`/api/artifacts/${artifact.id}/versions/1/restore`, "POST")).status).toBe(201);
    expect((await artifacts.version(artifact.id, 3))?.author).toEqual({ type: "person" });
  });
});

describe("turnAuthor", () => {
  it("names the model of the answer being written, and nobody when no turn runs", async () => {
    const { repository, conversation } = await setup();
    expect(await turnAuthor(repository, conversation.id)).toBeNull();
    await repository.insertMessage({
      conversationId: conversation.id,
      seq: 1,
      role: "assistant",
      parts: [],
      status: "streaming",
      model: { connectionId: "con_1", modelId: "claude-sonnet-5-5" },
      modelLabel: "Sonnet 5.5",
      connectionLabel: "Northwind",
      compareGroup: null,
    });
    expect(await turnAuthor(repository, conversation.id)).toEqual({ type: "ai", model: "Sonnet 5.5" });
  });
});
