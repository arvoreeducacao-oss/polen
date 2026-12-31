import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { parseSyncRecord, type SyncEntity, type SyncRecord } from "@polen/shared";
import { ChatRepository } from "../../chat/repository.ts";
import { openDatabase, type DatabaseHandle } from "../../db/client.ts";
import { conversations, files, messages } from "../../db/schema.ts";
import { codeSessions } from "../code/schema.ts";
import {
  workArtifactData,
  workArtifacts,
  workArtifactVersions,
  workProjectFiles,
  workProjects,
  workResearchRuns,
} from "../work/schema.ts";
import { SyncRecords, maxToolSummaryChars, writeAll } from "./records.ts";
import { syncPlaces } from "./schema.ts";

const at = "2026-11-26T12:00:00.000Z";
const digest = "a".repeat(64);

const handles: DatabaseHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
});

async function engine() {
  const handle = await openDatabase({ memory: true });
  handles.push(handle);
  const records = new SyncRecords(handle.db, {
    digestOf: async (file) => (file.id === "file_missing_bytes" ? null : digest),
    storagePathFor: (id) => `/data/files/${id}`,
  });
  return { db: handle.db, client: handle.client, chats: new ChatRepository(handle.db), records };
}

async function seedDesktop() {
  const desktop = await engine();
  const { db, chats } = desktop;
  await db.insert(workProjects).values({
    id: "prj_q4",
    name: "Q4 planning",
    description: "Plans for the quarter",
    instructions: "Answer in short bullet points.",
    modelConnectionId: "con_local_ollama",
    modelId: "llama",
    memoryScope: "project",
    createdAt: at,
    updatedAt: at,
  });
  const conversation = await chats.createConversation({
    kind: "code",
    projectId: "prj_q4",
    model: { connectionId: "con_local_ollama", modelId: "llama" },
    effort: null,
  });
  await chats.updateConversation(conversation.id, { title: "Fix rounding in invoice totals", pinned: true });
  const question = await chats.insertMessage({
    conversationId: conversation.id,
    seq: 0,
    role: "user",
    parts: [{ type: "text", text: "Invoice totals are off by a cent." }],
    status: "done",
    model: null,
    modelLabel: null,
    connectionLabel: null,
    compareGroup: null,
  });
  const answer = await chats.insertMessage({
    conversationId: conversation.id,
    seq: 1,
    role: "assistant",
    parts: [],
    status: "streaming",
    model: { connectionId: "con_local_ollama", modelId: "llama" },
    modelLabel: "Llama",
    connectionLabel: "Ollama",
    compareGroup: null,
  });
  await chats.finishMessage(answer.id, {
    parts: [
      {
        type: "tool",
        id: "call_1",
        name: "run_command",
        title: "Ran npm test invoice",
        input: { command: "npm test invoice", env: { API_TOKEN: "secret-value" } },
        output: `3 failed\n${"stack trace line\n".repeat(200)}`,
        status: "done",
      },
      { type: "text", text: "It now converts first and rounds once at the end." },
    ],
    rounds: [{ text: "", toolCalls: [], toolResults: [], native: null }],
    status: "done",
    errorCode: null,
    usage: { inputTokens: 1200, outputTokens: 300, costMicros: 4500 },
    model: { connectionId: "con_local_ollama", modelId: "llama" },
    modelLabel: "Llama",
    connectionLabel: "Ollama",
  });
  await db.insert(files).values({
    id: "file_spec",
    name: "spec.pdf",
    mime: "application/pdf",
    size: 2048,
    storagePath: "/Users/iara/.moss/files/file_spec",
    conversationId: conversation.id,
    createdAt: at,
  });
  await db.insert(workProjectFiles).values({ projectId: "prj_q4", fileId: "file_spec", tokens: 300, addedAt: at });
  await db.insert(workArtifacts).values({
    id: "art_notes",
    conversationId: conversation.id,
    projectId: null,
    title: "Rounding notes",
    kind: "markdown",
    latestVersion: 1,
    createdAt: at,
    updatedAt: at,
  });
  await db
    .insert(workArtifactVersions)
    .values({ artifactId: "art_notes", version: 1, content: "# Notes", authorType: "ai", createdAt: at });
  await db.insert(codeSessions).values({
    conversationId: conversation.id,
    folderPath: "/Users/iara/code/billing-api",
    workPath: "/Users/iara/code/billing-api",
    isGit: true,
    worktree: false,
    branch: "moss/invoice-rounding",
    runsOn: "this_computer",
    permissionMode: "ask",
    planFirst: false,
    createdAt: at,
    updatedAt: at,
  });
  await db.insert(workResearchRuns).values({
    id: "res_1",
    conversationId: conversation.id,
    messageId: answer.id,
    stepsJson: JSON.stringify([{ title: "Searched currency rules" }]),
    sourcesJson: JSON.stringify([{ url: "https://example.com/rounding" }]),
    createdAt: at,
    updatedAt: at,
  });
  return { ...desktop, conversationId: conversation.id, questionId: question.id, answerId: answer.id };
}

async function everyRecord(source: { records: SyncRecords }): Promise<SyncRecord[]> {
  const out: SyncRecord[] = [];
  for (const key of await source.records.sharedKeys()) {
    const record = await source.records.read(key.entity, key.id);
    if (record) out.push(record);
  }
  return out;
}

describe("sync records", () => {
  it("reads every shared record in a form that passes the wire contract", async () => {
    const desktop = await seedDesktop();

    const records = await everyRecord(desktop);

    const entities = new Set<SyncEntity>(records.map((record) => record.entity));
    expect([...entities].sort()).toEqual(
      [
        "artifact",
        "artifact_version",
        "code_session",
        "conversation",
        "file",
        "message",
        "project",
        "project_file",
        "research_run",
      ].sort(),
    );
    for (const record of records) expect(parseSyncRecord(JSON.parse(JSON.stringify(record)))).toEqual(record);
  });

  it("keeps only the step name and a one line summary of tool calls, never their input or full output", async () => {
    const desktop = await seedDesktop();

    const answer = await desktop.records.read("message", desktop.answerId);

    expect(answer?.deleted).toBe(false);
    if (answer?.entity !== "message" || answer.deleted) throw new Error("expected a message");
    const tool = answer.data.parts.find((part) => part.type === "tool");
    expect(tool).toEqual({
      type: "tool",
      id: "call_1",
      name: "run_command",
      title: "Ran npm test invoice",
      input: null,
      output: "3 failed",
      status: "done",
    });
    expect(JSON.stringify(answer)).not.toContain("secret-value");
    expect(JSON.stringify(answer)).not.toContain("con_local_ollama");
  });

  it("clips a long tool summary", async () => {
    const desktop = await seedDesktop();
    await desktop.db
      .update(messages)
      .set({
        partsJson: JSON.stringify([
          { type: "tool", id: "c", name: "read", title: null, input: {}, output: "x".repeat(5000), status: "done" },
        ]),
      })
      .where(eq(messages.id, desktop.answerId));

    const answer = await desktop.records.read("message", desktop.answerId);

    if (answer?.entity !== "message" || answer.deleted) throw new Error("expected a message");
    const tool = answer.data.parts[0];
    expect(tool?.type === "tool" ? tool.output?.length : 0).toBe(maxToolSummaryChars);
  });

  it("shares only the folder name of a code session, never its path on disk", async () => {
    const desktop = await seedDesktop();

    const session = await desktop.records.read("code_session", desktop.conversationId);

    expect(session).toEqual({
      entity: "code_session",
      id: desktop.conversationId,
      deleted: false,
      data: {
        folderName: "billing-api",
        repoUrl: null,
        isGit: true,
        branch: "moss/invoice-rounding",
        prNumber: null,
        prUrl: null,
        updatedAt: at,
      },
    });
  });

  it("leaves out anonymous conversations and files whose bytes are missing", async () => {
    const desktop = await engine();
    const anonymous = await desktop.chats.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito: true,
    });
    await desktop.db.insert(files).values({
      id: "file_missing_bytes",
      name: "lost.txt",
      mime: "text/plain",
      size: 1,
      storagePath: "/nowhere",
      createdAt: at,
    });

    expect(await desktop.records.read("conversation", anonymous.id)).toBeNull();
    expect(await desktop.records.read("code_session", anonymous.id)).toBeNull();
    expect(await desktop.records.read("file", "file_missing_bytes")).toBeNull();
    expect((await desktop.records.sharedKeys()).map((key) => key.id)).not.toContain(anonymous.id);
  });

  it("keeps no change log, so writing a conversation leaves nothing else behind", async () => {
    const desktop = await seedDesktop();

    const leftovers = await desktop.client.execute(
      "SELECT type, name FROM sqlite_master WHERE name IN ('sync_changes', 'sync_clock', 'sync_tracking') OR (type = 'trigger' AND name LIKE 'sync_track_%')",
    );
    const kept = await desktop.client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('sync_records', 'sync_places') ORDER BY name",
    );

    expect(leftovers.rows).toEqual([]);
    expect(kept.rows.map((row) => row.name)).toEqual(["sync_places", "sync_records"]);
  });

  it("reports a record that no longer exists as deleted", async () => {
    const desktop = await engine();

    expect(await desktop.records.read("project_file", "prj_q4:file_spec")).toEqual({
      entity: "project_file",
      id: "prj_q4:file_spec",
      deleted: true,
    });
    expect(await desktop.records.read("project_file", "no-separator")).toBeNull();
  });

  it("recreates every record on another engine, with code sessions as a place and no local connection", async () => {
    const desktop = await seedDesktop();
    const cloud = await engine();

    const records = await everyRecord(desktop);
    for (const record of records) await writeAll(cloud.db, cloud.records.writes(record, "dev_northwindmac0001"));

    for (const record of records) expect(await cloud.records.read(record.entity, record.id)).toEqual(record);
    const [conversation] = await cloud.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, desktop.conversationId));
    expect(conversation).toMatchObject({ modelConnectionId: null, modelId: null, incognito: false, pinned: true });
    expect(await cloud.db.select().from(codeSessions)).toEqual([]);
    const [place] = await cloud.db.select().from(syncPlaces);
    expect(place).toMatchObject({ origin: "dev_northwindmac0001", folderName: "billing-api" });
    const [file] = await cloud.db.select().from(files).where(eq(files.id, "file_spec"));
    expect(file?.storagePath).toBe("/data/files/file_spec");
    const [message] = await cloud.db.select().from(messages).where(eq(messages.id, desktop.answerId));
    expect(message).toMatchObject({ roundsJson: null, modelConnectionId: null });
  });

  it("deletes what an artifact saved when its deletion arrives", async () => {
    const desktop = await seedDesktop();
    const cloud = await engine();
    for (const record of await everyRecord(desktop)) {
      await writeAll(cloud.db, cloud.records.writes(record, "dev_northwindmac0001"));
    }
    await cloud.db
      .insert(workArtifactData)
      .values({ artifactId: "art_notes", key: "items", value: '["Milk"]', size: 8, updatedAt: at });
    await desktop.db.delete(workArtifacts).where(eq(workArtifacts.id, "art_notes"));
    const deletion = await desktop.records.read("artifact", "art_notes");
    expect(deletion).toMatchObject({ deleted: true });
    if (deletion) await writeAll(cloud.db, cloud.records.writes(deletion, "dev_northwindmac0001"));
    expect(await cloud.db.select().from(workArtifacts).where(eq(workArtifacts.id, "art_notes"))).toEqual([]);
    expect(await cloud.db.select().from(workArtifactData)).toEqual([]);
  });

  it("applies an update and a deletion over an existing copy", async () => {
    const desktop = await seedDesktop();
    const cloud = await engine();
    for (const record of await everyRecord(desktop)) {
      await writeAll(cloud.db, cloud.records.writes(record, "dev_northwindmac0001"));
    }

    await desktop.db.update(workProjects).set({ name: "Q4 plan" }).where(eq(workProjects.id, "prj_q4"));
    await desktop.db.delete(workProjectFiles).where(eq(workProjectFiles.projectId, "prj_q4"));
    for (const [entity, id] of [
      ["project", "prj_q4"],
      ["project_file", "prj_q4:file_spec"],
    ] as const) {
      const record = await desktop.records.read(entity, id);
      if (record) await writeAll(cloud.db, cloud.records.writes(record, "dev_northwindmac0001"));
    }

    const [project] = await cloud.db.select().from(workProjects);
    expect(project?.name).toBe("Q4 plan");
    expect(await cloud.db.select().from(workProjectFiles)).toEqual([]);
  });
});
