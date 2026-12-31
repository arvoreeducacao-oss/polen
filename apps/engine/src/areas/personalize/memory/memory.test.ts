import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { Conversation, MessagePart } from "@polen/shared";
import { ChatRepository } from "../../../chat/repository.ts";
import { ArtifactRepository } from "../../work/artifacts/repository.ts";
import { ProjectRepository } from "../../work/projects/repository.ts";
import { FileService } from "../../../files/service.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { openDatabase } from "../../../db/client.ts";
import { conversations, messages } from "../../../db/schema.ts";
import { SettingsService } from "../../../settings/service.ts";
import { ConnectorStore } from "../connectors/store.ts";
import { buildExport } from "../data/export.ts";
import { dataRoutes } from "../data/routes.ts";
import { parseChatGpt, parseClaude, parseHistory, readHistoryFiles, saveHistory } from "../data/history.ts";
import { parseClaudeProjects } from "../data/projects.ts";
import { SkillStore } from "../skills/store.ts";
import { appliesTo, MemoryStore } from "./store.ts";
import { memoryContributor, pastChatPageChars } from "./tools.ts";

const turnRequest = { webSearch: false, research: false };

async function setup() {
  const { db } = await openDatabase({ memory: true });
  const settings = new SettingsService(db);
  const memory = new MemoryStore({ db, settings });
  const repository = new ChatRepository(db);
  return { db, settings, memory, repository };
}

const chatGptExport = [
  {
    title: "Pricing ideas",
    create_time: 1_700_000_000,
    update_time: 1_700_000_500,
    conversation_id: "gpt-1",
    current_node: "c",
    mapping: {
      root: { parent: null, message: null },
      a: {
        parent: "root",
        message: { author: { role: "system" }, content: { content_type: "text", parts: ["hidden"] } },
      },
      b: {
        parent: "a",
        message: {
          author: { role: "user" },
          create_time: 1_700_000_100,
          content: { content_type: "text", parts: ["How should Northwind price the pro plan?"] },
        },
      },
      c: {
        parent: "b",
        message: {
          author: { role: "assistant" },
          create_time: 1_700_000_200,
          content: { content_type: "text", parts: ["Start at 49 per seat."] },
        },
      },
    },
  },
];

function importRoute(db: Awaited<ReturnType<typeof setup>>["db"], settings: SettingsService, memory: MemoryStore) {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-import-"));
  const app = dataRoutes({
    db,
    files: new FileService({ db, dataDir }),
    settings,
    memory,
    skills: new SkillStore({ db, dataDir }),
    connectors: new ConnectorStore(db),
  });
  return (...files: { name: string; bytes: Uint8Array }[]) => {
    const form = new FormData();
    form.set("source", "claude");
    for (const file of files) form.append("files", new File([file.bytes], file.name));
    return app.request("/import/history", { method: "POST", body: form });
  };
}

const claudeExport = [
  {
    uuid: "claude-1",
    name: "Board update",
    created_at: "2026-10-01T12:00:00Z",
    updated_at: "2026-10-01T12:05:00Z",
    chat_messages: [
      { sender: "human", text: "Draft the board update", created_at: "2026-10-01T12:00:00Z" },
      {
        sender: "assistant",
        content: [{ type: "text", text: "Here is a draft." }],
        created_at: "2026-10-01T12:01:00Z",
      },
    ],
  },
];

describe("history parsers", () => {
  it("follows the current branch of a ChatGPT conversation and drops system messages", () => {
    const [chat] = parseChatGpt(chatGptExport);
    expect(chat?.title).toBe("Pricing ideas");
    expect(chat?.messages.map((message) => [message.role, message.text])).toEqual([
      ["user", "How should Northwind price the pro plan?"],
      ["assistant", "Start at 49 per seat."],
    ]);
  });

  it("reads Claude messages from content blocks or text", () => {
    const [chat] = parseClaude(claudeExport);
    expect(chat?.messages.map((message) => message.text)).toEqual(["Draft the board update", "Here is a draft."]);
  });

  it("reads a Claude export that comes in several zip parts", () => {
    const first = zipSync({ "conversations.json": strToU8(JSON.stringify(claudeExport)) });
    const second = zipSync({
      "conversations-2.json": strToU8(JSON.stringify([{ ...claudeExport[0], uuid: "claude-2" }])),
      "images/a.png": new Uint8Array([1, 2, 3]),
    });
    const { items } = readHistoryFiles([
      { name: "part-1.zip", bytes: first },
      { name: "part-2.zip", bytes: second },
    ]);
    expect(parseHistory("claude", items).map((chat) => chat.externalId)).toEqual(["claude-1", "claude-2"]);
  });

  it("keeps a Claude chat whose fields come as null", () => {
    const [chat] = parseClaude([
      {
        uuid: "claude-null",
        name: null,
        created_at: null,
        updated_at: null,
        chat_messages: [
          { uuid: "m1", sender: "human", text: "Plan the offsite", content: null, created_at: null, attachments: null },
          {
            uuid: "m2",
            sender: "assistant",
            text: null,
            content: [
              { type: "text", text: "Here is a plan.", citations: null },
              { type: "text", text: null },
            ],
            created_at: "2026-10-01T12:01:00Z",
          },
          { uuid: "m3", sender: null, text: "Nobody sent this" },
        ],
      },
    ]);
    expect(chat?.messages.map((message) => [message.role, message.text])).toEqual([
      ["user", "Plan the offsite"],
      ["assistant", "Here is a plan."],
    ]);
  });

  it("imports only the Claude branch the person kept after editing a message", () => {
    const root = "00000000-0000-4000-8000-000000000000";
    const message = (uuid: string, parent: string, sender: string, text: string, createdAt: string) => ({
      uuid,
      parent_message_uuid: parent,
      sender,
      text,
      content: [{ type: "text", text }],
      created_at: createdAt,
    });
    const conversation = {
      uuid: "claude-branch",
      name: "Offsite",
      chat_messages: [
        message("h1", root, "human", "Plan the offsite", "2026-10-01T12:00:00Z"),
        message("a1", "h1", "assistant", "Lisbon works.", "2026-10-01T12:00:05Z"),
        message("h2", root, "human", "Plan the offsite in Porto", "2026-10-01T12:01:00Z"),
        message("a2", "h2", "assistant", "Porto works.", "2026-10-01T12:01:05Z"),
        message("h3", "a2", "human", "Book it", "2026-10-01T12:02:00Z"),
        message("a3", "h3", "assistant", "Booked.", "2026-10-01T12:02:05Z"),
      ],
    };
    const [latest] = parseClaude([conversation]);
    expect(latest?.messages.map((entry) => entry.text)).toEqual([
      "Plan the offsite in Porto",
      "Porto works.",
      "Book it",
      "Booked.",
    ]);
    const [pinned] = parseClaude([{ ...conversation, current_leaf_message_uuid: "a1" }]);
    expect(pinned?.messages.map((entry) => entry.text)).toEqual(["Plan the offsite", "Lisbon works."]);
    const [broken] = parseClaude([
      { ...conversation, chat_messages: conversation.chat_messages.filter((entry) => entry.uuid !== "a2") },
    ]);
    expect(broken?.messages).toHaveLength(4);
  });

  it("turns Claude artifacts into versioned artifacts, keeps pasted text and drops the unsupported block notice", () => {
    const [chat] = parseClaude([
      {
        uuid: "claude-artifact",
        name: "Board summary",
        chat_messages: [
          {
            uuid: "h1",
            sender: "human",
            text: "Summarize this",
            content: [{ type: "text", text: "Summarize this" }],
            attachments: [{ file_name: "notes.txt", extracted_content: "Revenue grew ```fast```" }],
          },
          {
            uuid: "a1",
            sender: "assistant",
            text: "This block is not supported on your current device yet.",
            content: [
              { type: "thinking", thinking: "Reading the notes" },
              {
                type: "tool_use",
                name: "artifacts",
                input: {
                  id: "summary",
                  type: "text/markdown",
                  title: "Summary",
                  command: "create",
                  content: "# Revenue",
                },
              },
              {
                type: "tool_use",
                name: "artifacts",
                input: {
                  id: "chart",
                  type: "application/vnd.ant.code",
                  language: "python",
                  title: "Chart",
                  command: "create",
                  content: "print(1)",
                },
              },
              {
                type: "tool_use",
                name: "artifacts",
                input: { id: "summary", command: "update", old_str: "Revenue", new_str: "Revenue grew" },
              },
              {
                type: "tool_use",
                name: "artifacts",
                input: { id: "summary", command: "update", old_str: "missing", new_str: "lost" },
              },
              {
                type: "tool_use",
                name: "artifacts",
                input: { type: "text/html", content: "<p>No id</p>" },
              },
              { type: "tool_result", name: "artifacts", content: [{ type: "text", text: "OK" }] },
            ],
          },
        ],
      },
    ]);
    expect(chat?.messages.map((message) => [message.text, message.artifacts])).toEqual([
      ["Summarize this\n\n**notes.txt**\n\n````\nRevenue grew ```fast```\n````", undefined],
      [
        "```html\n<p>No id</p>\n```",
        [
          { key: "summary", version: 1 },
          { key: "chart", version: 1 },
          { key: "summary", version: 2 },
        ],
      ],
    ]);
    expect(
      chat?.artifacts?.map(({ key, title, kind, language, versions }) => ({
        key,
        title,
        kind,
        language,
        contents: versions.map((version) => version.content),
      })),
    ).toEqual([
      { key: "summary", title: "Summary", kind: "markdown", language: null, contents: ["# Revenue", "# Revenue grew"] },
      { key: "chart", title: "Chart", kind: "code", language: "python", contents: ["print(1)"] },
    ]);
    const [placeholderOnly] = parseClaude([
      {
        uuid: "claude-thinking",
        chat_messages: [
          { uuid: "h1", sender: "human", text: "Hi", content: [{ type: "text", text: "Hi" }] },
          {
            uuid: "a1",
            sender: "assistant",
            text: "This block is not supported on your current device yet.",
            content: [{ type: "thinking", thinking: "Thinking" }],
          },
        ],
      },
    ]);
    expect(placeholderOnly?.messages.map((message) => message.text)).toEqual(["Hi"]);
  });

  it("keeps a ChatGPT chat whose nodes carry null fields", () => {
    const [chat] = parseChatGpt([
      {
        title: null,
        conversation_id: "gpt-null",
        current_node: "c",
        mapping: {
          root: { parent: null, message: null },
          a: {
            parent: "root",
            message: {
              author: { role: "user" },
              content: { content_type: "text", parts: ["Hi"], text: null },
              metadata: null,
            },
          },
          b: { parent: "a", message: { author: null, content: null } },
          c: { parent: "b", message: { author: { role: "assistant" }, content: { parts: ["Hello"] } } },
        },
      },
    ]);
    expect(chat?.messages.map((message) => [message.role, message.text])).toEqual([
      ["user", "Hi"],
      ["assistant", "Hello"],
    ]);
  });

  it("lists the chat and project parts of a Claude export manifest and nothing else", () => {
    const base = "https://claude.ai/export/0f0f0f0f-0000-4000-8000-000000000001/download";
    const manifest = {
      instructions: "Download each file using the export_url.",
      created_at: "2026-12-07T14:46:46.538106+00:00",
      total_files: 6,
      data_files: [
        {
          batch_index: 0,
          export_url: `${base}/a1`,
          category: "light_metadata",
          part: 0,
          filename: "light_metadata-000.zip",
        },
        { batch_index: 1, export_url: `${base}/b2`, category: "projects", part: 0, filename: "projects-000.zip" },
        {
          batch_index: 2,
          export_url: `${base}/c3`,
          category: "conversations",
          part: 0,
          filename: "conversations-000.zip",
        },
        {
          batch_index: 3,
          export_url: `${base}/d4`,
          category: "conversations",
          part: 1,
          filename: "../conversations-001.zip",
        },
        {
          batch_index: 4,
          export_url: "https://example.com/e5",
          category: "conversations",
          filename: "conversations-002.zip",
        },
        {
          batch_index: 5,
          export_url: "javascript:alert(1)",
          category: "conversations",
          filename: "conversations-003.zip",
        },
      ],
      version: "1.0",
    };
    const files = readHistoryFiles([{ name: "manifest.json", bytes: strToU8(JSON.stringify(manifest)) }]);
    expect(files).toEqual({
      items: [],
      manifests: 1,
      exportParts: [
        { filename: "projects-000.zip", url: `${base}/b2` },
        { filename: "conversations-000.zip", url: `${base}/c3` },
        { filename: "conversations-001.zip", url: `${base}/d4` },
      ],
      cowork: [],
    });
    const users = readHistoryFiles([{ name: "users.json", bytes: strToU8(JSON.stringify([{ uuid: "u1" }])) }]);
    expect(users).toEqual({ items: [{ uuid: "u1" }], manifests: 0, exportParts: [], cowork: [] });
    expect(parseHistory("claude", users.items)).toEqual([]);
  });

  it("reads every JSON inside a downloaded conversations part, and chat folders inside other zips", () => {
    const part = zipSync({
      "data/0001.json": strToU8(JSON.stringify(claudeExport)),
      "images/a.png": new Uint8Array([1, 2, 3]),
    });
    const fromPart = readHistoryFiles([{ name: "conversations-000 (1).zip", bytes: part }]);
    expect(parseHistory("claude", fromPart.items).map((chat) => chat.externalId)).toEqual(["claude-1"]);
    const jsonNamedZip = readHistoryFiles([
      { name: "conversations-000.zip", bytes: strToU8(JSON.stringify([{ ...claudeExport[0], uuid: "claude-json" }])) },
    ]);
    expect(parseHistory("claude", jsonNamedZip.items).map((chat) => chat.externalId)).toEqual(["claude-json"]);
    const noExtension = readHistoryFiles([{ name: "conversations", bytes: strToU8(JSON.stringify(claudeExport)) }]);
    expect(noExtension.items).toHaveLength(1);
    const other = zipSync({
      "export/conversations/0001.json": strToU8(JSON.stringify([{ ...claudeExport[0], uuid: "claude-3" }])),
      "export/users.json": strToU8(JSON.stringify([{ uuid: "u1" }])),
    });
    const fromOther = readHistoryFiles([{ name: "data.zip", bytes: other }]);
    expect(fromOther.items).toHaveLength(1);
    expect(parseHistory("claude", fromOther.items).map((chat) => chat.externalId)).toEqual(["claude-3"]);
  });

  it("answers a manifest upload with the parts to download, then imports the downloaded part", async () => {
    const { db, settings, memory } = await setup();
    const upload = importRoute(db, settings, memory);
    const url = "https://claude.ai/export/0f0f0f0f-0000-4000-8000-000000000001/download/c3";
    const manifest = {
      data_files: [{ category: "conversations", filename: "conversations-000.zip", export_url: url }],
    };
    const listed = await upload({ name: "manifest.json", bytes: strToU8(JSON.stringify(manifest)) });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({
      imported: 0,
      skipped: 0,
      messages: 0,
      exportParts: [{ filename: "conversations-000.zip", url }],
    });
    const offsite = await upload({
      name: "manifest.json",
      bytes: strToU8(
        JSON.stringify({ data_files: [{ category: "memories", filename: "memories-000.zip", export_url: url }] }),
      ),
    });
    expect(offsite.status).toBe(400);
    expect(await offsite.json()).toEqual({ error: "export_manifest" });
    const part = zipSync({ "conversations.json": strToU8(JSON.stringify(claudeExport)) });
    const imported = await upload({ name: "conversations-000.zip", bytes: part });
    expect(imported.status).toBe(200);
    expect(await imported.json()).toEqual({ imported: 1, skipped: 0, messages: 2, artifacts: 0 });
  });

  it("imports Claude projects with their instructions and knowledge files, once", async () => {
    const { db, settings, memory } = await setup();
    const upload = importRoute(db, settings, memory);
    const project = (uuid: string, extra: Record<string, unknown> = {}) => ({
      uuid,
      name: "Northwind launch",
      description: "Everything about the spring launch",
      is_private: true,
      is_starter_project: false,
      prompt_template: "Answer as the Northwind launch team.",
      created_at: "2026-10-01T12:00:00.000000Z",
      updated_at: "2026-10-02T12:00:00.000000Z",
      creator: { uuid: "u1", full_name: "Ada Northwind" },
      docs: [
        { uuid: "d1", filename: "brief.md", content: "# Brief\n\nShip in March.", created_at: "2026-10-01T12:00:00Z" },
        {
          uuid: "d2",
          filename: "pricing.pdf",
          content: "Pro plan at 49 per seat.",
          created_at: "2026-10-01T12:00:00Z",
        },
        { uuid: "d3", filename: "empty.txt", content: "", created_at: "2026-10-01T12:00:00Z" },
      ],
      ...extra,
    });
    const part = zipSync({
      "projects/p1.json": strToU8(JSON.stringify(project("p1"))),
      "projects/starter.json": strToU8(
        JSON.stringify(project("starter", { name: "How to use Claude", is_starter_project: true })),
      ),
    });
    const chats = zipSync({ "conversations.json": strToU8(JSON.stringify(claudeExport)) });
    const first = await upload(
      { name: "projects-000.zip", bytes: part },
      { name: "conversations-000.zip", bytes: chats },
    );
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      imported: 1,
      skipped: 0,
      messages: 2,
      artifacts: 0,
      projects: 1,
      skippedProjects: 0,
    });
    const projects = new ProjectRepository(db);
    const [saved] = await projects.list();
    expect(saved).toMatchObject({
      name: "Northwind launch",
      description: "Everything about the spring launch",
      instructions: "Answer as the Northwind launch team.",
      fileCount: 2,
    });
    expect((await projects.files(saved!.id)).map((file) => [file.name, file.mime, file.status])).toEqual([
      ["brief.md", "text/markdown", "ready"],
      ["pricing.pdf.txt", "text/plain", "ready"],
    ]);
    expect((await projects.fileTexts(saved!.id)).map((file) => file.text)).toEqual([
      "# Brief\n\nShip in March.",
      "Pro plan at 49 per seat.",
    ]);

    const again = await upload({ name: "projects-000.zip", bytes: part });
    expect(await again.json()).toEqual({
      imported: 0,
      skipped: 0,
      messages: 0,
      artifacts: 0,
      projects: 0,
      skippedProjects: 1,
    });
    expect(await projects.list()).toHaveLength(1);

    const longInstructions = "Keep it short. ".repeat(2_000);
    const older = zipSync({
      "data/projects.json": strToU8(JSON.stringify([project("p2", { prompt_template: longInstructions, docs: [] })])),
      "data/users.json": strToU8(JSON.stringify([{ uuid: "u1" }])),
    });
    const fromOlder = await upload({ name: "data-2026-10-02.zip", bytes: older });
    expect(await fromOlder.json()).toMatchObject({ projects: 1, skippedProjects: 0 });
    const latest = (await projects.list()).find((entry) => entry.id !== saved!.id);
    expect(latest?.instructions).toBe(longInstructions.slice(0, 20_000));
    expect((await projects.fileTexts(latest!.id)).map((file) => [file.name, file.text])).toEqual([
      ["instructions.md", longInstructions],
    ]);
  });

  it("reads Claude projects and leaves chats, users and the starter project out", () => {
    expect(
      parseClaudeProjects([
        ...claudeExport,
        { uuid: "u1", full_name: "Ada Northwind" },
        { uuid: "s1", name: "How to use Claude", is_starter_project: true, prompt_template: "", docs: [] },
        {
          uuid: "p3",
          name: null,
          description: null,
          prompt_template: null,
          docs: [{ filename: null, content: "Notes" }],
        },
      ]),
    ).toEqual([
      {
        source: "claude",
        externalId: "p3",
        name: "Claude",
        description: "",
        instructions: "",
        docs: [{ name: "document-1.txt", content: "Notes" }],
      },
    ]);
  });

  it("saves imported chats once with their dates", async () => {
    const { db, repository } = await setup();
    const parsed = parseHistory("chatgpt", chatGptExport);
    expect(await saveHistory(db, parsed)).toEqual({ imported: 1, skipped: 0, messages: 2, artifacts: 0 });
    expect(await saveHistory(db, parsed)).toEqual({ imported: 0, skipped: 1, messages: 0, artifacts: 0 });
    const [chat] = await repository.listConversations({ limit: 10 });
    expect(chat?.title).toBe("Pricing ideas");
    expect(chat?.createdAt.startsWith("2023-11-14")).toBe(true);
    const messages = await repository.listMessages(chat!.id);
    expect(messages.map((message) => message.modelLabel)).toEqual([null, "ChatGPT"]);
  });

  it("saves Claude artifacts with their versions and adds them to chats imported before", async () => {
    const { db, repository } = await setup();
    const exported = (uuid: string) => ({
      uuid,
      name: "Launch page",
      chat_messages: [
        { uuid: "h1", sender: "human", content: [{ type: "text", text: "Make a launch page" }] },
        {
          uuid: "a1",
          parent_message_uuid: "h1",
          sender: "assistant",
          content: [
            { type: "text", text: "Here it is." },
            {
              type: "tool_use",
              name: "artifacts",
              input: { id: "page", type: "text/html", title: "Launch", command: "create", content: "<h1>Hi</h1>" },
            },
          ],
        },
        { uuid: "h2", parent_message_uuid: "a1", sender: "human", content: [{ type: "text", text: "Say hello" }] },
        {
          uuid: "a2",
          parent_message_uuid: "h2",
          sender: "assistant",
          content: [
            {
              type: "tool_use",
              name: "artifacts",
              input: { id: "page", command: "update", old_str: "Hi", new_str: "Hello" },
            },
          ],
        },
      ],
    });
    const artifacts = new ArtifactRepository(db);
    const [fresh] = parseClaude([exported("claude-page")]);
    expect(await saveHistory(db, [fresh!])).toEqual({ imported: 1, skipped: 0, messages: 4, artifacts: 1 });
    const [chat] = await repository.listConversations({ limit: 10 });
    const [artifact] = await artifacts.list({ conversationId: chat!.id, limit: 10 });
    expect(artifact).toMatchObject({ title: "Launch", kind: "html", latestVersion: 2 });
    expect((await artifacts.version(artifact!.id, 1))?.content).toBe("<h1>Hi</h1>");
    expect((await artifacts.version(artifact!.id, 2))?.content).toBe("<h1>Hello</h1>");
    const stored = await repository.listMessages(chat!.id);
    expect(stored.map((message) => message.parts)).toEqual([
      [{ type: "text", text: "Make a launch page" }],
      [
        { type: "text", text: "Here it is." },
        { type: "artifact", artifactId: artifact!.id, version: 1, title: "Launch", kind: "html" },
      ],
      [{ type: "text", text: "Say hello" }],
      [{ type: "artifact", artifactId: artifact!.id, version: 2, title: "Launch", kind: "html" }],
    ]);

    const [older] = parseClaude([exported("claude-older")]);
    const { artifacts: _dropped, ...withoutArtifacts } = older!;
    await saveHistory(db, [withoutArtifacts]);
    expect(await saveHistory(db, [older!])).toEqual({ imported: 0, skipped: 1, messages: 0, artifacts: 1 });
    expect(await saveHistory(db, [older!])).toEqual({ imported: 0, skipped: 1, messages: 0, artifacts: 0 });
    expect(await artifacts.list({ limit: 10 })).toHaveLength(2);
  });

  it("adds the messages a Claude chat got after the last import, and leaves chats continued here alone", async () => {
    const { db, repository } = await setup();
    const artifacts = new ArtifactRepository(db);
    const turns = [
      {
        uuid: "h1",
        sender: "human",
        created_at: "2026-12-01T10:00:00Z",
        content: [{ type: "text", text: "Draft a plan" }],
      },
      {
        uuid: "a1",
        parent_message_uuid: "h1",
        sender: "assistant",
        created_at: "2026-12-01T10:01:00Z",
        content: [
          { type: "text", text: "Here is the plan." },
          {
            type: "tool_use",
            name: "artifacts",
            input: { id: "plan", type: "text/markdown", title: "Plan", command: "create", content: "Step one" },
          },
        ],
      },
      {
        uuid: "h2",
        parent_message_uuid: "a1",
        sender: "human",
        created_at: "2026-12-08T09:00:00Z",
        content: [{ type: "text", text: "Add a second step" }],
      },
      {
        uuid: "a2",
        parent_message_uuid: "h2",
        sender: "assistant",
        created_at: "2026-12-08T09:01:00Z",
        content: [
          {
            type: "tool_use",
            name: "artifacts",
            input: { id: "plan", command: "update", old_str: "Step one", new_str: "Step one\nStep two" },
          },
          {
            type: "tool_use",
            name: "artifacts",
            input: { id: "notes", type: "text/markdown", title: "Notes", command: "create", content: "Remember" },
          },
        ],
      },
    ];
    const exported = (uuid: string, count: number) => ({
      uuid,
      name: "Plan",
      created_at: "2026-12-01T10:00:00Z",
      updated_at: turns[count - 1]!.created_at,
      chat_messages: turns.slice(0, count),
    });

    const [early] = parseClaude([exported("claude-plan", 2)]);
    expect(await saveHistory(db, [early!])).toEqual({ imported: 1, skipped: 0, messages: 2, artifacts: 1 });
    const [later] = parseClaude([exported("claude-plan", 4)]);
    expect(await saveHistory(db, [later!])).toEqual({
      imported: 0,
      skipped: 0,
      updated: 1,
      messages: 2,
      artifacts: 1,
    });
    expect(await saveHistory(db, [later!])).toEqual({ imported: 0, skipped: 1, messages: 0, artifacts: 0 });

    const [chat] = await repository.listConversations({ limit: 10 });
    expect(chat?.updatedAt.startsWith("2026-12-08T09:01")).toBe(true);
    const listed = await artifacts.list({ conversationId: chat!.id, limit: 10 });
    const plan = listed.find((artifact) => artifact.title === "Plan");
    const notes = listed.find((artifact) => artifact.title === "Notes");
    expect(plan).toMatchObject({ latestVersion: 2 });
    expect((await artifacts.version(plan!.id, 2))?.content).toBe("Step one\nStep two");
    const stored = await repository.listMessages(chat!.id);
    expect(stored.map((message) => message.parts)).toEqual([
      [{ type: "text", text: "Draft a plan" }],
      [
        { type: "text", text: "Here is the plan." },
        { type: "artifact", artifactId: plan!.id, version: 1, title: "Plan", kind: "markdown" },
      ],
      [{ type: "text", text: "Add a second step" }],
      [
        { type: "artifact", artifactId: plan!.id, version: 2, title: "Plan", kind: "markdown" },
        { type: "artifact", artifactId: notes!.id, version: 1, title: "Notes", kind: "markdown" },
      ],
    ]);

    const [continuedEarly] = parseClaude([exported("claude-continued", 2)]);
    await saveHistory(db, [continuedEarly!]);
    const continued = (await repository.listConversations({ limit: 10 })).find(
      (conversation) => conversation.id !== chat!.id,
    );
    await db.insert(messages).values({
      id: "msg-here",
      conversationId: continued!.id,
      seq: 2,
      role: "user",
      partsJson: JSON.stringify([{ type: "text", text: "Asked here instead" }]),
      status: "done",
      createdAt: "2026-12-05T12:00:00Z",
    });
    const [continuedLater] = parseClaude([exported("claude-continued", 4)]);
    expect(await saveHistory(db, [continuedLater!])).toEqual({ imported: 0, skipped: 1, messages: 0, artifacts: 0 });
    expect(await repository.listMessages(continued!.id)).toHaveLength(3);
  });
});

describe("memory", () => {
  const conversation = (patch: Partial<Conversation>): Conversation => ({
    id: "chat_1",
    title: "",
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
    pinned: false,
    incognito: false,
    archivedAt: null,
    createdAt: "",
    updatedAt: "",
    ...patch,
  });

  it("keeps project and code memories to their place", () => {
    expect(appliesTo({ scope: "everywhere", projectId: null }, null)).toBe(true);
    expect(appliesTo({ scope: "project", projectId: "prj_1" }, conversation({ projectId: "prj_1" }))).toBe(true);
    expect(appliesTo({ scope: "project", projectId: "prj_1" }, conversation({ projectId: "prj_2" }))).toBe(false);
    expect(appliesTo({ scope: "code", projectId: null }, conversation({ kind: "code" }))).toBe(true);
    expect(appliesTo({ scope: "code", projectId: null }, conversation({}))).toBe(false);
  });

  it("puts memories in the prompt and lets the model remember, once", async () => {
    const { db, memory, repository } = await setup();
    const chat = await repository.createConversation({ kind: "chat", projectId: "prj_1", model: null, effort: null });
    await memory.create({
      text: "Prefers answers in Portuguese",
      scope: "everywhere",
      projectId: null,
      source: "manual",
      conversationId: null,
    });
    const contributor = memoryContributor({ store: memory, repository, db });
    const { instructions, tools } = await contributor(chat.id, turnRequest);
    expect(instructions[0]).toContain("Prefers answers in Portuguese");

    const remember = tools.find((tool) => tool.definition.name === "remember");
    const signal = new AbortController().signal;
    await remember!.run(
      { text: "Works on the Northwind CS team", scope: "project" },
      { conversationId: chat.id, signal },
    );
    await remember!.run(
      { text: "works on the northwind cs team", scope: "project" },
      { conversationId: chat.id, signal },
    );
    const saved = (await memory.list()).filter((item) => item.source === "chat");
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ scope: "project", projectId: "prj_1" });
  });

  it("stops remembering when memory is off and still searches past chats", async () => {
    const { db, memory, repository } = await setup();
    await saveHistory(db, parseHistory("claude", claudeExport));
    const current = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    await memory.savePreferences({ enabled: false });
    const { instructions, tools } = await memoryContributor({ store: memory, repository, db })(current.id, turnRequest);
    expect(instructions).toEqual([]);
    expect(tools.map((tool) => tool.definition.name)).toEqual(["search_past_chats", "read_past_chat"]);
    const found = await tools[0]!.run(
      { query: "board update" },
      { conversationId: current.id, signal: new AbortController().signal },
    );
    expect(found.output).toContain('title="Board update"');
  });

  it("keeps a project with its own memory apart from the rest", async () => {
    const { db, memory, repository } = await setup();
    const say = async (conversationId: string, text: string) =>
      repository.insertMessage({
        conversationId,
        seq: 0,
        role: "user",
        parts: [{ type: "text", text }],
        status: "done",
        model: null,
        modelLabel: null,
        connectionLabel: null,
        compareGroup: null,
      });
    const inside = await repository.createConversation({ kind: "chat", projectId: "prj_1", model: null, effort: null });
    const earlierInside = await repository.createConversation({
      kind: "chat",
      projectId: "prj_1",
      model: null,
      effort: null,
    });
    const outside = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const earlierOutside = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    await say(earlierInside.id, "the launch budget is final");
    await say(earlierOutside.id, "the launch party is on Friday");
    await memory.create({
      text: "Likes tea",
      scope: "everywhere",
      projectId: null,
      source: "manual",
      conversationId: null,
    });
    await memory.create({
      text: "Budget owner",
      scope: "project",
      projectId: "prj_1",
      source: "manual",
      conversationId: null,
    });
    const contributor = memoryContributor({
      store: memory,
      repository,
      db,
      projectScope: async (conversationId) =>
        conversationId === inside.id || conversationId === earlierInside.id
          ? { projectId: "prj_1", connectorIds: null, memoryScope: "project" }
          : null,
    });
    const signal = new AbortController().signal;
    const tool = (tools: ToolHandler[], name: string) => tools.find((item) => item.definition.name === name)!;

    const insideTurn = await contributor(inside.id, turnRequest);
    expect(insideTurn.instructions[0]).toContain("Budget owner");
    expect(insideTurn.instructions[0]).not.toContain("Likes tea");
    await tool(insideTurn.tools, "remember").run(
      { text: "Reports to the CFO", scope: "everywhere" },
      { conversationId: inside.id, signal },
    );
    expect((await memory.list()).find((item) => item.text === "Reports to the CFO")).toMatchObject({
      scope: "project",
      projectId: "prj_1",
    });
    const insideSearch = await tool(insideTurn.tools, "search_past_chats").run(
      { query: "launch" },
      { conversationId: inside.id, signal },
    );
    expect(insideSearch.output).toContain("budget is final");
    expect(insideSearch.output).not.toContain("party");

    const outsideTurn = await contributor(outside.id, turnRequest);
    expect(outsideTurn.instructions[0]).not.toContain("Budget owner");
    const outsideSearch = await tool(outsideTurn.tools, "search_past_chats").run(
      { query: "launch" },
      { conversationId: outside.id, signal },
    );
    expect(outsideSearch.output).toContain("party");
    expect(outsideSearch.output).not.toContain("budget is final");
  });

  it("finds an earlier chat by title and reads it in full, with its attached files", async () => {
    const { db, memory, repository } = await setup();
    const files = new FileService({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-past-chat-")) });
    const earlier = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    await repository.updateConversation(earlier.id, { title: "Quarterly plan" });
    const notes = await files.save({
      name: "notes.txt",
      mime: "text/plain",
      bytes: strToU8("Hire two designers in March"),
    });
    const add = (seq: number, role: "user" | "assistant", parts: MessagePart[]) =>
      repository.insertMessage({
        conversationId: earlier.id,
        seq,
        role,
        parts,
        status: "done",
        model: null,
        modelLabel: null,
        connectionLabel: null,
        compareGroup: null,
      });
    await add(0, "user", [
      { type: "attachment", fileId: notes.id, name: notes.name, mime: notes.mime, size: notes.size },
      { type: "text", text: "Summarize <these> notes" },
    ]);
    await add(1, "assistant", [{ type: "text", text: "The plan adds two designers." }]);
    const current = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const { tools } = await memoryContributor({ store: memory, repository, db, files })(current.id, turnRequest);
    const tool = (name: string) => tools.find((item) => item.definition.name === name)!;
    const context = { conversationId: current.id, signal: new AbortController().signal };

    const recent = await tool("search_past_chats").run({}, context);
    expect(recent.output).toContain(`id="${earlier.id}"`);
    expect(recent.output).not.toContain(current.id);
    const byTitle = await tool("search_past_chats").run({ query: "quarterly" }, context);
    expect(byTitle.output).toContain(`id="${earlier.id}" title="Quarterly plan"`);

    const read = await tool("read_past_chat").run({ chatId: earlier.id }, context);
    expect(read.isError).toBe(false);
    expect(read.output).toContain('page="1" pages="1"');
    expect(read.output).toContain("Hire two designers in March");
    expect(read.output).toContain("Summarize &lt;these&gt; notes");
    expect(read.output).toContain('<message role="assistant"');
    expect(read.output).toContain("The plan adds two designers.");

    expect((await tool("read_past_chat").run({ chatId: current.id }, context)).isError).toBe(true);
    expect((await tool("read_past_chat").run({ chatId: "chat_missing" }, context)).isError).toBe(true);
  });

  it("lists a recent chat behind many chats of a project that keeps to itself", async () => {
    const { db, memory, repository } = await setup();
    const older = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    await db.update(conversations).set({ updatedAt: "2020-01-01T00:00:00.000Z" }).where(eq(conversations.id, older.id));
    const kept = new Set<string>();
    for (let index = 0; index < 35; index += 1)
      kept.add(
        (await repository.createConversation({ kind: "chat", projectId: "prj_1", model: null, effort: null })).id,
      );
    const current = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const { tools } = await memoryContributor({
      store: memory,
      repository,
      db,
      projectScope: async (conversationId) =>
        kept.has(conversationId) ? { projectId: "prj_1", connectorIds: null, memoryScope: "project" } : null,
    })(current.id, turnRequest);
    const search = tools.find((item) => item.definition.name === "search_past_chats")!;
    const recent = await search.run({}, { conversationId: current.id, signal: new AbortController().signal });
    expect(recent.output).toBe(`<chat id="${older.id}" title="Untitled" date="2020-01-01" />`);
  });

  it("reads a long earlier chat in pages", async () => {
    const { db, memory, repository } = await setup();
    const earlier = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    await repository.insertMessage({
      conversationId: earlier.id,
      seq: 0,
      role: "user",
      parts: [{ type: "text", text: `${"a".repeat(pastChatPageChars)}THE END` }],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    const current = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const { tools } = await memoryContributor({ store: memory, repository, db })(current.id, turnRequest);
    const read = tools.find((item) => item.definition.name === "read_past_chat")!;
    const context = { conversationId: current.id, signal: new AbortController().signal };

    const first = await read.run({ chatId: earlier.id }, context);
    expect(first.output).toContain('page="1" pages="2"');
    expect(first.output).toContain("Read page 2 for more.");
    expect(first.output).not.toContain("THE END");
    const second = await read.run({ chatId: earlier.id, page: 2 }, context);
    expect(second.output).toContain('page="2" pages="2"');
    expect(second.output).toContain("THE END");
  });

  it("does not read an incognito chat or one from a project that keeps to itself", async () => {
    const { db, memory, repository } = await setup();
    const secret = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito: true,
    });
    const kept = await repository.createConversation({ kind: "chat", projectId: "prj_1", model: null, effort: null });
    const current = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const { tools } = await memoryContributor({
      store: memory,
      repository,
      db,
      projectScope: async (conversationId) =>
        conversationId === kept.id ? { projectId: "prj_1", connectorIds: null, memoryScope: "project" } : null,
    })(current.id, turnRequest);
    const read = tools.find((item) => item.definition.name === "read_past_chat")!;
    const context = { conversationId: current.id, signal: new AbortController().signal };

    expect((await read.run({ chatId: secret.id }, context)).isError).toBe(true);
    expect((await read.run({ chatId: kept.id }, context)).isError).toBe(true);
  });

  it("leaves memory out of incognito chats and their words out of search", async () => {
    const { db, memory, repository } = await setup();
    await memory.create({
      text: "Likes tea",
      scope: "everywhere",
      projectId: null,
      source: "manual",
      conversationId: null,
    });
    const secret = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito: true,
    });
    await repository.insertMessage({
      conversationId: secret.id,
      seq: 0,
      role: "user",
      parts: [{ type: "text", text: "the surprise party plan" }],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    const contributor = memoryContributor({ store: memory, repository, db });

    expect(await contributor(secret.id, turnRequest)).toEqual({ instructions: [], tools: [] });

    const current = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const { tools } = await contributor(current.id, turnRequest);
    const search = tools.find((tool) => tool.definition.name === "search_past_chats");
    const found = await search!.run(
      { query: "surprise party" },
      { conversationId: current.id, signal: new AbortController().signal },
    );
    expect(found.output).toBe("No earlier chat mentions that.");
  });
});

describe("export", () => {
  it("writes memory, chats, skills and connectors without secrets", async () => {
    const { db, settings, memory } = await setup();
    await memory.create({ text: "Uses pnpm", scope: "code", projectId: null, source: "manual", conversationId: null });
    await saveHistory(db, parseHistory("claude", claudeExport));
    const zip = await buildExport({
      db,
      settings,
      memory,
      skills: new SkillStore({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-export-")) }),
      connectors: new ConnectorStore(db),
      locale: "pt-BR",
    });
    const files = unzipSync(zip);
    const names = Object.keys(files);
    expect(names).toContain("polen-export/memory.md");
    expect(names).toContain("polen-export/chats.json");
    expect(names.some((name) => /polen-export\/chats\/2026-10-01-board-update-.+\.md$/.test(name))).toBe(true);
    const markdown = new TextDecoder().decode(
      files[names.find((name) => name.endsWith(".md") && name.includes("chats/"))!],
    );
    expect(markdown).toContain("**Você**");
    expect(new TextDecoder().decode(files["polen-export/memory.md"])).toContain("Uses pnpm");
  });
});
