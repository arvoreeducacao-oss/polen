import { afterEach, describe, expect, it } from "vitest";
import {
  defaultCompanyPolicies,
  type CompanyChatUpload,
  type MessagePart,
  type ModelSelection,
  type MyCompany,
} from "@polen/shared";
import { codeSessions } from "../areas/code/schema.ts";
import { ChatRepository } from "../chat/repository.ts";
import { openDatabase, type DatabaseHandle } from "../db/client.ts";
import { SettingsService } from "../settings/service.ts";
import { auditStep, auditUploadBytes, CompanyAuditOutbox, sizeOf, type AuditClient } from "./audit-outbox.ts";
import { syncRecords } from "../areas/sync/schema.ts";

const handles: DatabaseHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
});

const company = {
  version: "v1",
  company: { name: "Northwind", timeZone: "America/Sao_Paulo", domains: ["northwind.example.com"] },
  person: { id: "person-iara-01", name: "Iara", email: "iara@northwind.example.com", role: "member", groups: [] },
  connections: [],
  limit: {
    spentMicros: 0,
    limitMicros: null,
    warnAtPercent: 80,
    state: "ok",
    resetsAt: "2026-12-01T03:00:00.000Z",
    source: "default",
    groupId: null,
  },
  policies: defaultCompanyPolicies,
  connectors: { allowed: [], custom: "blocked" },
  skills: [],
  ownSkills: true,
} as unknown as MyCompany;

const companyModel: ModelSelection = { connectionId: "company-conn-anthropic-1", modelId: "claude-sonnet-5-5" };

class FakeCompany implements AuditClient {
  chats: CompanyChatUpload[][] = [];
  sessions: unknown[][] = [];
  member = true;
  down = false;
  async me() {
    return this.member ? company : null;
  }
  place() {
    return this.member ? "https://polen.northwind.example.com/gateway" : null;
  }
  async uploadChats(body: { chats: CompanyChatUpload[] }) {
    if (this.down) throw new Error("unavailable");
    expect(sizeOf(body)).toBeLessThanOrEqual(2 * 1024 * 1024);
    this.chats.push(body.chats);
  }
  async uploadIncognito(body: { sessions: unknown[] }) {
    if (this.down) throw new Error("unavailable");
    this.sessions.push(body.sessions);
  }
}

async function setup() {
  const handle = await openDatabase({ memory: true });
  handles.push(handle);
  const repository = new ChatRepository(handle.db);
  const settings = new SettingsService(handle.db);
  const client = new FakeCompany();
  const outbox = new CompanyAuditOutbox({ db: handle.db, settings, client });
  const say = async (
    conversationId: string,
    seq: number,
    role: "user" | "assistant",
    parts: MessagePart[],
    options: { model?: ModelSelection; status?: "done" | "streaming"; cost?: number } = {},
  ) => {
    const message = await repository.insertMessage({
      conversationId,
      seq,
      role,
      parts,
      status: options.status ?? "done",
      model: options.model ?? null,
      modelLabel: options.model ? "Sonnet 5.5" : null,
      connectionLabel: null,
      compareGroup: null,
    });
    if (options.cost !== undefined) {
      await repository.finishMessage(message.id, {
        parts,
        rounds: [],
        status: "done",
        errorCode: null,
        usage: { inputTokens: 10, outputTokens: 5, costMicros: options.cost },
        model: options.model ?? null,
        modelLabel: "Sonnet 5.5",
        connectionLabel: null,
      });
    }
    return message;
  };
  return { handle, repository, client, outbox, say };
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
const text = (value: string): MessagePart => ({ type: "text", text: value });

describe("the company audit outbox", () => {
  it("sends only what was said after the engine joined the company, once, with steps, files and the model", async () => {
    const { repository, client, outbox, say } = await setup();
    const before = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    await say(before.id, 0, "user", [text("Before the company")]);
    await pause();
    await outbox.flush();
    expect(client.chats).toEqual([]);

    await pause();
    const chat = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: companyModel,
      effort: null,
    });
    await say(chat.id, 0, "user", [
      text("Find the Q3 plan"),
      { type: "attachment", fileId: "file_1", name: "notes.pdf", mime: "application/pdf", size: 2048 },
    ]);
    await say(
      chat.id,
      1,
      "assistant",
      [
        {
          type: "tool",
          id: "call_1",
          name: "drive_read",
          title: "Read a Drive item",
          input: { id: "itm_1" },
          output: "Q3 plan (drive:itm_1)\nRevenue grew in every region.",
          status: "done",
        },
        {
          type: "tool",
          id: "call_2",
          name: "web_search",
          title: "Searched the web",
          input: {},
          output: "x",
          status: "done",
        },
        { type: "reasoning", text: "thinking out loud" },
        text("Here is the plan."),
      ],
      { model: companyModel, cost: 1200 },
    );
    await outbox.flush();
    expect(client.chats).toHaveLength(1);
    const [upload] = client.chats[0] ?? [];
    expect(upload).toMatchObject({ chatId: chat.id, engine: "moss", place: null });
    expect(upload?.messages).toHaveLength(2);
    expect(upload?.messages[0]).toMatchObject({
      role: "user",
      text: "Find the Q3 plan",
      files: [{ name: "notes.pdf", size: 2048 }],
      model: null,
    });
    expect(upload?.messages[1]).toMatchObject({
      role: "assistant",
      text: "Here is the plan.",
      steps: [
        { kind: "drive_read", summary: "Q3 plan (drive:itm_1)" },
        { kind: "web_search", summary: "Searched the web" },
      ],
      model: { label: "Sonnet 5.5", source: "company" },
      costMicros: null,
    });
    expect(JSON.stringify(upload)).not.toContain("Revenue grew");
    expect(JSON.stringify(upload)).not.toContain("thinking out loud");

    await outbox.flush();
    expect(client.chats).toHaveLength(1);
    await say(chat.id, 2, "user", [text("Thanks")]);
    await outbox.flush();
    expect(client.chats[1]?.[0]?.messages.map((message) => message.text)).toEqual(["Thanks"]);
  });

  it("leaves out what came over from a Mac, since that Mac sent its own", async () => {
    const { handle, repository, client, outbox, say } = await setup();
    await outbox.flush();
    await pause();
    const chat = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: companyModel,
      effort: null,
    });
    const imported = await say(chat.id, 0, "user", [text("Asked on the Mac")]);
    await handle.db
      .insert(syncRecords)
      .values({ entity: "message", entityId: imported.id, origin: "dev_northwindmac0001" });
    await say(chat.id, 1, "user", [text("Asked on the cloud computer")]);

    await outbox.flush();

    expect(client.chats.flat().flatMap((upload) => upload.messages.map((message) => message.text))).toEqual([
      "Asked on the cloud computer",
    ]);
  });

  it("waits for an answer that is still being written, and retries what the service did not take", async () => {
    const { repository, client, outbox, say } = await setup();
    await outbox.flush();
    await pause();
    const chat = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    await say(chat.id, 0, "user", [text("Hello")]);
    const answer = await say(chat.id, 1, "assistant", [text("Hel")], { status: "streaming" });
    client.down = true;
    await outbox.flush();
    expect(client.chats).toEqual([]);
    client.down = false;
    await outbox.flush();
    expect(client.chats[0]?.[0]?.messages.map((message) => message.role)).toEqual(["user"]);
    await repository.finishMessage(answer.id, {
      parts: [text("Hello there")],
      rounds: [],
      status: "done",
      errorCode: null,
      usage: { inputTokens: 1, outputTokens: 1, costMicros: 30 },
      model: null,
      modelLabel: null,
      connectionLabel: null,
    });
    await outbox.flush();
    expect(client.chats[1]?.[0]?.messages).toMatchObject([{ role: "assistant", text: "Hello there", costMicros: 30 }]);
  });

  it("records an incognito chat as a count with no content, and again only when it grows", async () => {
    const { repository, client, outbox, say } = await setup();
    await outbox.flush();
    await pause();
    const secret = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: companyModel,
      effort: null,
      incognito: true,
    });
    await say(secret.id, 0, "user", [text("Private question")]);
    await say(secret.id, 1, "assistant", [text("Private answer")], { model: companyModel });
    await outbox.flush();
    expect(client.chats).toEqual([]);
    expect(client.sessions).toHaveLength(1);
    expect(client.sessions[0]).toEqual([
      expect.objectContaining({
        id: secret.id,
        messages: 2,
        engine: "moss",
        models: [{ label: "Sonnet 5.5", source: "company" }],
        costMicros: null,
      }),
    ]);
    expect(JSON.stringify(client.sessions)).not.toContain("Private");
    await outbox.flush();
    expect(client.sessions).toHaveLength(1);
    await say(secret.id, 2, "user", [text("One more")]);
    await outbox.flush();
    expect(client.sessions[1]).toEqual([expect.objectContaining({ messages: 3 })]);
  });

  it("names a code chat's folder without its path, and sends nothing without a company", async () => {
    const { handle, repository, client, outbox, say } = await setup();
    await outbox.flush();
    await pause();
    const code = await repository.createConversation({ kind: "code", projectId: null, model: null, effort: null });
    await handle.db.insert(codeSessions).values({
      conversationId: code.id,
      folderPath: "/home/ada/projects/northwind-site",
      workPath: "/work/northwind-site",
      isGit: true,
      worktree: false,
      runsOn: "this_computer",
      permissionMode: "ask",
      planFirst: false,
      createdAt: code.createdAt,
      updatedAt: code.createdAt,
    });
    await say(code.id, 0, "user", [text("Fix the footer")]);
    client.member = false;
    await outbox.flush();
    expect(client.chats).toEqual([]);
    client.member = true;
    await outbox.flush();
    expect(client.chats[0]?.[0]?.place).toEqual({ kind: "repo", name: "northwind-site" });
    expect(JSON.stringify(client.chats)).not.toContain("/home/ada");
  });

  it("splits a chat too large for one upload across sends", async () => {
    const { repository, client, outbox, say } = await setup();
    await outbox.flush();
    await pause();
    const chat = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    for (let seq = 0; seq < 16; seq += 1) await say(chat.id, seq, "user", [text("x".repeat(190_000))]);
    await outbox.flush();
    await outbox.flush();
    await outbox.flush();
    const sent = client.chats.flat().flatMap((upload) => upload.messages);
    expect(sent).toHaveLength(16);
    expect(new Set(sent.map((message) => message.id)).size).toBe(16);
    expect(client.chats.every((batch) => sizeOf({ chats: batch }) <= auditUploadBytes + 1024)).toBe(true);
  });

  it("sums up a Drive step from the first line of what the tool returned", () => {
    expect(
      auditStep({
        type: "tool",
        id: "call_1",
        name: "drive_search",
        title: null,
        input: {},
        output: "3 results for budget (drive:itm_9)\nmore",
        status: "done",
      }),
    ).toEqual({ kind: "drive_search", summary: "3 results for budget (drive:itm_9)" });
    expect(
      auditStep({ type: "tool", id: "c", name: "drive_read", title: "Read", input: {}, output: null, status: "error" }),
    ).toEqual({ kind: "drive_read", summary: "Read" });
  });
});
