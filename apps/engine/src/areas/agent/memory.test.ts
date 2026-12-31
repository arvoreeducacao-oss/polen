import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { Memory, PersonalAgentState } from "@polen/shared";
import { createEngine, type Engine } from "../../app.ts";
import { testIdentity } from "../../auth/test-identity.ts";
import { openDatabase } from "../../db/client.ts";
import { connections } from "../../db/schema.ts";
import { MemoryKeyStore } from "../../keystore/key-store.ts";
import type { ProviderAdapter, ProviderEvent, ProviderRequest } from "../../providers/types.ts";
import { maxCoreObserved, memoryLayers } from "../personalize/memory/tools.ts";
import { tasksTasks } from "../tasks/schema.ts";
import { sensitiveReason } from "./memory.ts";
import { agentMemoryPasses } from "./schema.ts";

const model = { connectionId: "con_northwind", modelId: "test-small" };

type Reply = (input: ProviderRequest) => AsyncGenerator<ProviderEvent>;

type Setup = {
  engine: Engine;
  database: Awaited<ReturnType<typeof openDatabase>>;
  call: (method: string, path: string, body?: unknown) => Promise<Response>;
  setClock: (at: number) => void;
  now: () => number;
  prompts: string[];
  systems: string[];
  toolNames: string[][];
  results: { output: string; isError: boolean }[];
  close: () => void;
};

let current: Setup | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

async function setup(options: { clock?: number; reply?: Reply } = {}): Promise<Setup> {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-agent-memory-"));
  let clock = options.clock ?? Date.parse("2026-12-07T10:00:00Z");
  const database = await openDatabase({ memory: true });
  const identity = testIdentity();
  const engine = await createEngine(
    { mode: "server", dataDir, host: "127.0.0.1", port: 4999, webDir: null, devOrigins: [], server: identity.server },
    {
      keys: new MemoryKeyStore(),
      database,
      cliEnv: { PATH: "" },
      identityKey: identity.key,
      tasks: { now: () => clock, start: false },
      agentNotify: async () => undefined,
    },
  );
  await database.db.insert(connections).values({
    id: model.connectionId,
    provider: "custom",
    kind: "api_key",
    label: "Northwind key",
    baseUrl: "http://127.0.0.1:1",
    account: null,
    status: "ready",
    errorCode: null,
    limitResetsAt: null,
    usageWindow: null,
    position: 0,
    modelsJson: JSON.stringify([
      {
        modelId: model.modelId,
        label: "Test small",
        contextTokens: null,
        supportsEffort: false,
        supportsImages: false,
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
      },
    ]),
    createdAt: "2026-11-01T00:00:00.000Z",
  });
  const prompts: string[] = [];
  const systems: string[] = [];
  const toolNames: string[][] = [];
  const results: { output: string; isError: boolean }[] = [];
  const adapter: ProviderAdapter = {
    runsOwnTools: false,
    stream: (input) => {
      const last = input.turns[input.turns.length - 1];
      const text = last?.role === "user" ? last.blocks.find((block) => block.type === "text") : undefined;
      if (input.pendingRounds.length === 0 && text?.type === "text") prompts.push(text.text);
      systems.push(input.system);
      toolNames.push(input.tools.map((tool) => tool.name));
      const round = input.pendingRounds[input.pendingRounds.length - 1];
      if (round) results.push(...round.toolResults);
      if (options.reply) return options.reply(input);
      return (async function* () {
        yield { type: "text", text: "Nada mudou." } as ProviderEvent;
        yield { type: "stop", reason: "end" } as ProviderEvent;
      })();
    },
    listModels: async () => [],
    check: async () => ({ ok: true, account: null }),
  };
  engine.services.runner.addAdapterResolver(async () => adapter);
  await engine.services.settings.write("tasks_time_zone", { timeZone: "America/Sao_Paulo", locale: "pt-BR" });
  const call = async (method: string, path: string, body?: unknown) =>
    engine.app.request(`http://127.0.0.1:4999${path}`, {
      method,
      headers: { ...identity.headers(method, path), "x-polen": "1", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const created: Setup = {
    engine,
    database,
    call,
    setClock: (at) => {
      clock = at;
    },
    now: () => clock,
    prompts,
    systems,
    toolNames,
    results,
    close: () => {
      engine.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
  current = created;
  return created;
}

async function waitFor<T>(read: () => Promise<T | null | undefined | false>): Promise<T> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("timed out");
}

const AgentResponse = z.object({ agent: PersonalAgentState });
const MemoryList = z.object({ memories: z.array(Memory) });

async function agentState(call: Setup["call"]) {
  return AgentResponse.parse(await (await call("GET", "/api/agent")).json()).agent;
}

async function notes(call: Setup["call"]): Promise<Memory[]> {
  return MemoryList.parse(await (await call("GET", "/api/memory")).json()).memories;
}

async function runPass(setup: Pick<Setup, "database" | "engine" | "now">): Promise<void> {
  await setup.database.db
    .update(tasksTasks)
    .set({ nextRunAt: new Date(setup.now() - 1000).toISOString() })
    .where(and(eq(tasksTasks.owner, "agent"), isNull(tasksTasks.deletedAt), eq(tasksTasks.prompt, "[agent:memory]")));
  await setup.engine.tasks.tick();
}

async function passes(database: Setup["database"]) {
  return database.db.select().from(agentMemoryPasses);
}

function toolCall(id: string, name: string, input: unknown): ProviderEvent {
  return { type: "tool_call", call: { id, name, input } } as ProviderEvent;
}

function textOf(input: ProviderRequest): string {
  const last = input.turns[input.turns.length - 1];
  const text = last?.role === "user" ? last.blocks.find((block) => block.type === "text") : undefined;
  return text?.type === "text" ? text.text : "";
}

describe("agent memory", () => {
  it("notes what it learns in a run, checks it at night against the conversation, and lets the person undo", async () => {
    const ids: { pending: string; manual: string; home: string } = { pending: "", manual: "", home: "" };
    const context = await setup({
      reply: (input) =>
        (async function* () {
          const rounds = input.pendingRounds.length;
          if (input.system.includes("nightly memory pass")) {
            if (rounds === 0) {
              yield toolCall("read_1", "memory_read_conversation", { conversation_id: ids.home });
              yield { type: "stop", reason: "tool_calls" } as ProviderEvent;
              return;
            }
            if (rounds === 1) {
              yield toolCall("revise_1", "memory_revise", {
                changes: [
                  { op: "accept", id: ids.pending, layer: "core", summary: "Anotei que a Ana cuida do design" },
                  {
                    op: "add",
                    text: "Fecha o relatório de vendas toda segunda de manhã.",
                    topic: "deadlines",
                    evidence: [ids.home],
                    summary: "Anotei o prazo do relatório de segunda",
                  },
                  { op: "remove", id: ids.manual, summary: "Apaguei uma nota" },
                  {
                    op: "add",
                    text: "O telefone do Bruno é 11 98888-7777.",
                    topic: "team",
                    evidence: [ids.home],
                    summary: "Anotei o telefone",
                  },
                  {
                    op: "add",
                    text: "prefere respostas curtas",
                    topic: "preferences",
                    evidence: [ids.home],
                    summary: "Anotei de novo uma nota que já existe",
                  },
                ],
              });
              yield { type: "stop", reason: "tool_calls" } as ProviderEvent;
              return;
            }
            yield { type: "text", text: "2 mudanças." } as ProviderEvent;
            yield { type: "stop", reason: "end" } as ProviderEvent;
            return;
          }
          if (textOf(input) === "[agent:brief]" && rounds === 0) {
            yield toolCall("learn_1", "agent_learn", {
              text: "A Ana Lima cuida do design e manda as telas às sextas.",
              topic: "team",
            });
            yield toolCall("learn_2", "agent_learn", {
              text: "O e-mail da Ana é ana@northwind.example.",
              topic: "team",
            });
            yield { type: "stop", reason: "tool_calls" } as ProviderEvent;
            return;
          }
          if (input.tools.some((tool) => tool.name === "recall") && rounds === 0 && textOf(input) === "prazos?") {
            yield toolCall("recall_1", "recall", { topic: "deadlines" });
            yield { type: "stop", reason: "tool_calls" } as ProviderEvent;
            return;
          }
          yield { type: "text", text: "Pronto." } as ProviderEvent;
          yield { type: "stop", reason: "end" } as ProviderEvent;
        })(),
    });
    const { engine, call, database, systems, toolNames, results } = context;
    const manual = await call("POST", "/api/memory", { text: "Prefere respostas curtas", scope: "everywhere" });
    ids.manual = z.object({ memory: Memory }).parse(await manual.json()).memory.id;
    await call("PATCH", "/api/agent", { status: "on" });
    const home = await waitFor(async () => (await agentState(call)).homeConversationId);
    ids.home = home;

    const pending = await waitFor(async () => (await notes(call)).find((note) => note.source === "agent"));
    expect(pending).toMatchObject({ layer: "pending", topic: "team", evidence: [home], conversationId: home });
    ids.pending = pending.id;
    expect(results.some((result) => result.isError && result.output.includes("sensitive_email_address"))).toBe(true);
    expect((await notes(call)).filter((note) => note.source === "agent")).toHaveLength(1);
    await waitFor(async () => !engine.services.runner.hasActiveTurns());
    expect(systems.some((system) => system.includes("note it in one sentence with agent_learn"))).toBe(true);

    const chat = z
      .object({ conversation: z.object({ id: z.string() }) })
      .parse(await (await call("POST", "/api/conversations", { kind: "chat", model })).json()).conversation;
    await call("POST", `/api/conversations/${chat.id}/messages`, { text: "oi", attachmentIds: [], model });
    await waitFor(async () => !engine.services.runner.hasActiveTurns());
    expect(systems[systems.length - 1]).not.toContain("Ana Lima");

    await runPass(context);
    const pass = await waitFor(async () => (await passes(database)).find((row) => row.status === "done"));
    expect(pass.changes).toBe(2);
    const passSystem = systems.find((system) => system.includes("nightly memory pass")) ?? "";
    expect(passSystem).toContain("Never change notes the person wrote by hand");
    const passTools = toolNames.find((names) => names.includes("memory_revise")) ?? [];
    expect([...passTools].sort()).toEqual(["memory_read_conversation", "memory_revise"]);
    expect(results.some((result) => result.output.startsWith(`<conversation id="${home}"`))).toBe(true);
    const revised = results.find((result) => result.output.startsWith("1. accept"))?.output ?? "";
    expect(revised).toContain("1. accept: done");
    expect(revised).toContain("2. add: done");
    expect(revised).toContain("3. remove: refused, note_not_yours");
    expect(revised).toContain("4. add: refused, sensitive_identifying_number");
    expect(revised).toContain("5. add: refused, already_noted");

    const after = await notes(call);
    expect(after.find((note) => note.id === ids.pending)).toMatchObject({ layer: "core" });
    expect(after.find((note) => note.id === ids.pending)?.checkedAt).toBeTruthy();
    expect(after.find((note) => note.topic === "deadlines")).toMatchObject({ layer: "index", source: "agent" });
    expect(after.find((note) => note.id === ids.manual)).toBeTruthy();

    const state = await agentState(call);
    const memoryDone = state.done.filter((entry) => entry.kind === "memory");
    expect(memoryDone.map((entry) => entry.text)).toEqual([
      "Notas: Anotei que a Ana cuida do design",
      "Notas: Anotei o prazo do relatório de segunda",
    ]);
    expect(memoryDone.every((entry) => entry.conversationId === home)).toBe(true);
    const listed = z
      .object({ conversations: z.array(z.object({ id: z.string() })) })
      .parse(await (await call("GET", "/api/conversations")).json()).conversations;
    expect(listed.map((conversation) => conversation.id)).not.toContain(pass.conversationId);

    await call("POST", `/api/conversations/${chat.id}/messages`, { text: "prazos?", attachmentIds: [], model });
    await waitFor(async () => !engine.services.runner.hasActiveTurns());
    const chatSystem = systems[systems.length - 1] ?? "";
    expect(chatSystem).toContain("[team] A Ana Lima cuida do design");
    expect(chatSystem).toContain("deadlines (1)");
    expect(chatSystem).not.toContain("relatório de vendas");
    expect(results.some((result) => result.output.includes("[deadlines] Fecha o relatório de vendas"))).toBe(true);

    const [accepted, added] = memoryDone;
    const deadline = after.find((note) => note.topic === "deadlines");
    const edited = await call("PATCH", `/api/memory/${deadline?.id}`, { text: "Fecha o relatório na segunda às 10h." });
    expect(edited.status).toBe(200);
    expect((await call("PATCH", `/api/agent/done/${accepted?.id}`, { undone: true })).status).toBe(200);
    const refused = await call("PATCH", `/api/agent/done/${added?.id}`, { undone: true });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "note_changed_since" });
    const undone = await notes(call);
    expect(undone.find((note) => note.id === ids.pending)).toMatchObject({ layer: "pending" });
    expect(undone.find((note) => note.id === deadline?.id)).toMatchObject({
      text: "Fecha o relatório na segunda às 10h.",
      source: "manual",
    });
    expect(undone.find((note) => note.id === ids.manual)).toBeTruthy();
    const reverted = await agentState(call);
    const revertedMemory = reverted.done.filter((entry) => entry.kind === "memory");
    expect(revertedMemory.find((entry) => entry.id === accepted?.id)?.undoneAt).toBeTruthy();
    expect(revertedMemory.find((entry) => entry.id === added?.id)?.undoneAt).toBeNull();
  });

  it("skips the nightly pass while paused, with memory off, while busy and when nothing is new", async () => {
    const context = await setup({ clock: Date.now() });
    const { engine, call, database, prompts, setClock } = context;
    await call("PATCH", "/api/agent", { status: "on" });
    await waitFor(async () => prompts.includes("[agent:brief]"));
    await waitFor(async () => !engine.services.runner.hasActiveTurns());

    await call("PATCH", "/api/agent", { status: "paused" });
    await runPass(context);
    expect(await passes(database)).toEqual([]);
    await call("PATCH", "/api/agent", { status: "on" });
    await call("PUT", "/api/memory/preferences", { enabled: false });
    await runPass(context);
    await call("PUT", "/api/memory/preferences", { enabled: true });
    expect(prompts).not.toContain("[agent:memory]");

    setClock(Date.now() + 1000);
    expect((await call("POST", "/api/agent/run", { kind: "memory" })).status).toBe(202);
    await waitFor(async () => (await passes(database)).some((row) => row.status === "done"));
    setClock(Date.now() + 2000);
    await runPass(context);
    const statuses = await waitFor(async () => {
      const rows = await passes(database);
      return rows.length === 3 && rows.every((row) => row.finishedAt) ? rows.map((row) => row.status) : null;
    });
    expect(statuses.sort()).toEqual(["done", "memory_off", "nothing_new"]);
    expect(prompts.filter((prompt) => prompt === "[agent:memory]")).toHaveLength(1);
  });

  it("keeps sensitive data out and the always-loaded layer small", () => {
    expect(sensitiveReason("Ana sends the weekly numbers on Mondays.")).toBeNull();
    expect(sensitiveReason("Ana's address is ana@northwind.example")).toBe("email_address");
    expect(sensitiveReason("The VPN password is in the drawer")).toBe("secret");
    expect(sensitiveReason("CPF 123.456.789-09")).toBe("identifying_number");
    expect(sensitiveReason("Renewal on 2027-03-15 for 3 schools")).toBeNull();
    expect(sensitiveReason("Fechamento em 15/03/2027 e 30/04/2027")).toBeNull();
    expect(sensitiveReason("Bruno: 11 98888-7777")).toBe("identifying_number");

    const note = (index: number, source: Memory["source"], layer: Memory["layer"]): Memory => ({
      id: `mem_${source}_${layer}_${index}`,
      text: `note ${index}`,
      scope: "everywhere",
      projectId: null,
      source,
      conversationId: null,
      topic: "team",
      layer,
      evidence: [],
      checkedAt: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
    const layers = memoryLayers([
      ...Array.from({ length: maxCoreObserved + 3 }, (_, index) => note(index, "agent", "core")),
      note(1, "agent", "pending"),
      note(2, "agent", "index"),
      note(3, "chat", "core"),
      note(4, "chat", "index"),
    ]);
    expect(layers.observed).toHaveLength(maxCoreObserved);
    expect(layers.said.map((item) => item.id)).toEqual(["mem_chat_core_3"]);
    expect(layers.indexed).toHaveLength(3 + 2);
    expect([...layers.observed, ...layers.said, ...layers.indexed].some((item) => item.layer === "pending")).toBe(
      false,
    );
  });
});
