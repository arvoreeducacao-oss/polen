import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PastedSecretList, splitHiddenSecrets, type ModelOption } from "@polen/shared";
import { ApprovalService } from "../../../approvals/service.ts";
import { ChatService } from "../../../chat/chat-service.ts";
import { ChatRepository } from "../../../chat/repository.ts";
import { StreamHub } from "../../../chat/stream-hub.ts";
import { TurnRunner } from "../../../chat/turn-runner.ts";
import type { ConnectionService } from "../../../connections/service.ts";
import { openDatabase, type DatabaseHandle } from "../../../db/client.ts";
import { FileService } from "../../../files/service.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import type { ProviderAdapter, ProviderEvent, ProviderRequest } from "../../../providers/types.ts";
import { ToolBridge } from "../../../tools/bridge.ts";
import { UsageRecorder } from "../../../usage/recorder.ts";
import { PastedSecrets } from "./pasted.ts";
import { SecretPrompts } from "./prompts.ts";
import { vaultRoutes } from "./routes.ts";
import { SecretVault } from "./vault.ts";

const pastedKey = `sk-proj-${"Nw7fQ2kL9xR4".repeat(4)}`;
const handles: DatabaseHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
});

const option: ModelOption = {
  connectionId: "con_test",
  provider: "custom",
  modelId: "test-small",
  label: "Test small",
  contextTokens: null,
  inputPerMillionUsd: null,
  outputPerMillionUsd: null,
  efforts: [],
  defaultEffort: null,
  supportsImages: false,
  supportsTools: true,
  recommended: true,
};

async function setup(options: { holdMs?: number; now?: () => number } = {}) {
  const handle = await openDatabase({ memory: true });
  handles.push(handle);
  const { db, client } = handle;
  const requests: ProviderRequest[] = [];
  const adapter: ProviderAdapter = {
    runsOwnTools: false,
    async *stream(request): AsyncGenerator<ProviderEvent> {
      requests.push(request);
      yield { type: "text", text: "I did not see the key. Keep it in the vault as OPENAI_API_KEY." };
      yield { type: "stop", reason: "end" };
    },
    listModels: async () => [],
    check: async () => ({ ok: true, account: null }),
  };
  const connections = {
    findModel: async () => option,
    get: async () => ({ id: "con_test", provider: "custom", baseUrl: null, label: "Test key" }),
    adapterFor: () => adapter,
    list: async () => [],
    models: async () => [option],
    clearExpiredLimits: async () => undefined,
  } as unknown as ConnectionService;
  const repository = new ChatRepository(db);
  const hub = new StreamHub();
  const files = new FileService({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-pasted-")) });
  const runner = new TurnRunner({
    repository,
    connections,
    files,
    hub,
    usage: new UsageRecorder(db),
    bridge: new ToolBridge(),
    baseUrl: () => "http://127.0.0.1:0",
  });
  const chat = new ChatService({ repository, connections, files, hub, runner, autoSwitch: async () => false });
  const keys = new MemoryKeyStore();
  const vault = await SecretVault.open({ db, keys });
  const pasted = new PastedSecrets({ vault, ...options });
  chat.addMessageFilter((conversationId, text) => pasted.hide(conversationId, text));
  const approvals = new ApprovalService({
    db,
    hub,
    allowEverything: async () => false,
    autonomous: async () => false,
  });
  const app = vaultRoutes({ vault, prompts: new SecretPrompts({ approvals, vault }), pasted });
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: { connectionId: "con_test", modelId: "test-small" },
    effort: null,
  });
  const streamed: string[] = [];
  hub.subscribe(conversation.id, (event) => streamed.push(JSON.stringify(event)));
  const settled = async () => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const current = await repository.listMessages(conversation.id);
      if (current.length > 1 && current.every((message) => message.status !== "streaming")) return current;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("the turn did not finish");
  };
  const call = (path: string, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { "content-type": "application/json" } });
  return { chat, client, keys, vault, pasted, conversation, requests, streamed, settled, call };
}

const dump = async (client: DatabaseHandle["client"]) => {
  const tables = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
  const rows: unknown[] = [];
  for (const table of tables.rows) {
    rows.push((await client.execute(`SELECT * FROM "${String(table.name)}"`)).rows);
  }
  return JSON.stringify(rows);
};

describe("a key pasted in a message", () => {
  it("never reaches the provider request, the stream or the database", async () => {
    const { chat, client, conversation, requests, streamed, settled } = await setup();

    await chat.send(conversation.id, {
      text: `use this OpenAI key to summarize the reviews ${pastedKey}`,
      attachmentIds: [],
      tools: { webSearch: false, research: false },
    });
    const messages = await settled();

    expect(requests.length).toBeGreaterThan(0);
    expect(JSON.stringify(requests)).not.toContain(pastedKey);
    expect(JSON.stringify(requests)).toContain("[hidden secret #sec_");
    expect(streamed.join("\n")).not.toContain(pastedKey);
    expect(await dump(client)).not.toContain(pastedKey);
    const user = messages.find((message) => message.role === "user");
    const text = user?.parts.find((part) => part.type === "text");
    expect(text?.type === "text" ? splitHiddenSecrets(text.text) : []).toEqual([
      { type: "text", text: "use this OpenAI key to summarize the reviews " },
      { type: "hidden", pastedId: expect.stringMatching(/^sec_/), kind: "openai", name: null },
    ]);
  });

  it("can be kept in the vault under a name, and only once", async () => {
    const { chat, client, conversation, vault, settled, call } = await setup();
    await chat.send(conversation.id, {
      text: pastedKey,
      attachmentIds: [],
      tools: { webSearch: false, research: false },
    });
    await settled();

    const listed = PastedSecretList.parse(await (await call(`/pasted?conversationId=${conversation.id}`)).json());
    expect(listed).toEqual({
      pasted: [{ id: expect.stringMatching(/^sec_/), kind: "openai", name: "OPENAI_API_KEY" }],
    });
    expect(JSON.stringify(listed)).not.toContain(pastedKey);

    const saved = await call(`/pasted/${listed.pasted[0]?.id}`, {
      method: "POST",
      body: JSON.stringify({ name: "OPENAI_API_KEY" }),
    });
    expect(saved.status).toBe(200);
    expect(await saved.text()).not.toContain(pastedKey);
    expect(vault.value("OPENAI_API_KEY")).toBe(pastedKey);
    expect(vault.list()).toMatchObject([{ name: "OPENAI_API_KEY", origin: "pasted" }]);
    expect(await dump(client)).not.toContain(pastedKey);

    const again = await call(`/pasted/${listed.pasted[0]?.id}`, {
      method: "POST",
      body: JSON.stringify({ name: "OPENAI_API_KEY" }),
    });
    expect(again.status).toBe(404);
  });

  it("refuses a name the vault already holds", async () => {
    const { pasted, vault, conversation, call } = await setup();
    await vault.save({ name: "OPENAI_API_KEY", value: "sk-old-value-000000", label: "OpenAI", origin: "asked" });
    pasted.hide(conversation.id, pastedKey);
    const [held] = pasted.list(conversation.id);

    const response = await call(`/pasted/${held?.id}`, {
      method: "POST",
      body: JSON.stringify({ name: "OPENAI_API_KEY" }),
    });

    expect(response.status).toBe(409);
    expect(vault.value("OPENAI_API_KEY")).toBe("sk-old-value-000000");
  });

  it("forgets the value when the person deletes it or after a while", async () => {
    let now = 1_000;
    const { pasted, conversation, call } = await setup({ holdMs: 500, now: () => now });
    pasted.hide(conversation.id, `${pastedKey} and ghp_${"A1b2C3d4E5f6".repeat(3)}`);
    const [first, second] = pasted.list(conversation.id);

    expect((await call(`/pasted/${first?.id}`, { method: "DELETE" })).status).toBe(200);
    expect(pasted.list(conversation.id).map((item) => item.id)).toEqual([second?.id]);

    now += 600;
    expect(pasted.list(conversation.id)).toEqual([]);
    expect(pasted.list("another_conversation")).toEqual([]);
  });

  it("names a pasted value that is already in the vault instead of holding it again", async () => {
    const { pasted, vault, conversation } = await setup();
    await vault.save({ name: "OPENAI_API_KEY", value: pastedKey, label: "OpenAI", origin: "asked" });

    expect(pasted.hide(conversation.id, `key: ${pastedKey}`)).toBe("key: [hidden secret OPENAI_API_KEY]");
    expect(pasted.list(conversation.id)).toEqual([]);
  });
});
