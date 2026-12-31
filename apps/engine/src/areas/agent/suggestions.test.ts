import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { AgentSubject, PersonalAgentState, agentToolNames, type AgentSuggestionDraft } from "@polen/shared";
import { createEngine } from "../../app.ts";
import { testIdentity } from "../../auth/test-identity.ts";
import { openDatabase } from "../../db/client.ts";
import { MemoryKeyStore } from "../../keystore/key-store.ts";
import { agentTools } from "./tools.ts";

let close: (() => void) | null = null;

afterEach(() => {
  close?.();
  close = null;
});

async function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-suggestions-"));
  const database = await openDatabase({ memory: true });
  const identity = testIdentity();
  const engine = await createEngine(
    { mode: "server", dataDir, host: "127.0.0.1", port: 4999, webDir: null, devOrigins: [], server: identity.server },
    {
      keys: new MemoryKeyStore(),
      database,
      cliEnv: { PATH: "" },
      identityKey: identity.key,
      tasks: { start: false },
      agentTurnHoldMs: 20,
      agentNotify: async () => undefined,
    },
  );
  close = () => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  };
  const call = async (method: string, path: string, body?: unknown) =>
    engine.app.request(`http://127.0.0.1:4999${path}`, {
      method,
      headers: { ...identity.headers(method, path), "x-polen": "1", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const state = async () =>
    z.object({ agent: PersonalAgentState }).parse(await (await call("GET", "/api/agent")).json()).agent;
  const { service } = engine.agent;
  await call("PATCH", "/api/agent", { status: "on" });
  const home = (await state()).homeConversationId ?? "";
  const sent: { conversationId: string; text: string }[] = [];
  const open = service as unknown as { send: (conversationId: string, text: string) => Promise<void> };
  open.send = async (conversationId, text) => {
    sent.push({ conversationId, text });
  };
  const titles = async () => (await state()).suggestions.map((item) => item.title);
  const first = async () => (await state()).suggestions[0]?.id ?? "";
  return { call, state, service, home, sent, open, titles, first };
}

const draft = (title: string, rest: Partial<AgentSuggestionDraft> = {}): AgentSuggestionDraft => ({
  title,
  reason: "The proposal went out on Tuesday.",
  subjectId: null,
  themeId: null,
  ...rest,
});

const subjectOf = async (response: Response) =>
  z.object({ subject: AgentSubject }).parse(await response.json()).subject;

describe("agent suggestions", () => {
  it("gives a suggestion the theme of the conversation it was made in, unless it names another", async () => {
    const { service, state, home } = await setup();
    const here = await service.createTheme({ name: "Northwind", emoji: "🧭", instructions: "", subjectIds: [] });
    const other = await service.createTheme({ name: "Travel", emoji: "🧳", instructions: "", subjectIds: [] });
    await service.suggest(here.conversationId, [draft("Chase the proposal"), draft("Book", { themeId: other.id })]);
    expect((await state()).suggestions.map((item) => item.themeId)).toEqual([here.id, other.id]);
    await service.suggest(home, [draft("Compare hotels")]);
    expect((await state()).suggestions.map((item) => item.themeId)).toEqual([null]);
  });

  it("keeps only the latest list, and the same suggestion stays the same one", async () => {
    const { state, service, home } = await setup();
    await service.suggest(home, [draft("Chase Northwind"), draft("Compare hotels")]);
    const before = (await state()).suggestions;
    await service.suggest(home, [draft("Write the agenda"), draft("chase northwind!", { reason: "Four days now." })]);
    const after = (await state()).suggestions;
    expect(after.map((item) => [item.title, item.reason])).toEqual([
      ["Write the agenda", "The proposal went out on Tuesday."],
      ["chase northwind!", "Four days now."],
    ]);
    expect(after[1]?.id).toBe(before[0]?.id);
  });

  it("does not bring back what the person dismissed, unless they undo it", async () => {
    const { call, service, home, titles, first } = await setup();
    await service.suggest(home, [draft("Chase Northwind")]);
    const id = await first();
    expect((await call("POST", `/api/agent/suggestions/${id}/dismiss`)).status).toBe(200);
    expect((await call("POST", `/api/agent/suggestions/${id}/start`)).status).toBe(409);
    expect((await service.suggest(home, [draft("chase  Northwind.")])).dismissed).toEqual(["chase  Northwind."]);
    expect(await titles()).toEqual([]);
    expect(await service.dismissedSuggestions()).toEqual(["Chase Northwind"]);
    expect((await call("POST", `/api/agent/suggestions/${id}/restore`)).status).toBe(200);
    expect(await titles()).toEqual(["Chase Northwind"]);
  });

  it("starts in the subject it belongs to, or opens one in its theme", async () => {
    const { call, state, service, home, sent, first, titles } = await setup();
    const subject = await service.upsertSubject(null, { title: "Northwind proposal", state: "waiting" });
    const theme = await service.createTheme({ name: "Fair", emoji: "🎪", instructions: "", subjectIds: [] });
    await service.suggest(home, [
      draft("Chase Northwind", { subjectId: subject.id }),
      draft("Compare hotels", { themeId: theme.id, subjectId: "subj_missing" }),
    ]);
    const started = await subjectOf(await call("POST", `/api/agent/suggestions/${await first()}/start`));
    expect(started).toMatchObject({ id: subject.id, state: "working" });
    expect(sent).toEqual([
      {
        conversationId: subject.conversationId,
        text: "[agent:start]\nChase Northwind\nThe proposal went out on Tuesday.",
      },
    ]);
    expect(await titles()).toEqual(["Compare hotels"]);
    const opened = await subjectOf(await call("POST", `/api/agent/suggestions/${await first()}/start`));
    expect(opened).toMatchObject({ title: "Compare hotels", themeId: theme.id, state: "working" });
    expect(sent[1]?.conversationId).toBe(opened.conversationId);
    expect((await state()).suggestions).toEqual([]);
  });

  it("keeps the suggestion when it cannot start", async () => {
    const { call, state, service, home, open, first, titles } = await setup();
    const subject = await service.upsertSubject(null, { title: "Northwind proposal", state: "waiting" });
    await service.suggest(home, [draft("Chase Northwind", { subjectId: subject.id })]);
    const id = await first();
    open.send = async () => {
      throw new Error("busy");
    };
    expect((await call("POST", `/api/agent/suggestions/${id}/start`)).status).toBe(409);
    expect(await titles()).toEqual(["Chase Northwind"]);
    expect((await state()).subjects[0]?.state).toBe("waiting");
    await call("PATCH", "/api/agent", { status: "paused" });
    expect((await call("POST", `/api/agent/suggestions/${id}/start`)).status).toBe(409);
    expect(await titles()).toEqual(["Chase Northwind"]);
  });

  it("shows the same suggestion once when the agent repeats it", async () => {
    const { service, home, titles } = await setup();
    await service.suggest(home, [draft("Chase Northwind"), draft("chase  Northwind!"), draft("Compare hotels")]);
    expect(await titles()).toEqual(["Chase Northwind", "Compare hotels"]);
  });

  it("hides a suggestion whose subject is already done, and a late click does not reopen it", async () => {
    const { call, state, sent, first, service, home, titles } = await setup();
    const subject = await service.upsertSubject(null, { title: "Northwind proposal", state: "waiting" });
    await service.suggest(home, [draft("Chase Northwind", { subjectId: subject.id })]);
    const id = await first();
    await service.updateSubject(subject.id, { state: "done" });
    expect(await titles()).toEqual([]);
    expect((await call("POST", `/api/agent/suggestions/${id}/start`)).status).toBe(409);
    expect((await state()).subjects[0]?.state).toBe("done");
    expect(sent).toEqual([]);
  });

  it("opens a subject with what the person asked for, and refuses while paused", async () => {
    const { call, state, sent } = await setup();
    const ask = { title: "Every Friday, sum up the week", request: "Every Friday, sum up the week and the fair." };
    const opened = await subjectOf(await call("POST", "/api/agent/subjects", ask));
    expect(sent).toEqual([{ conversationId: opened.conversationId, text: ask.request }]);
    await call("PATCH", "/api/agent", { status: "paused" });
    expect((await call("POST", "/api/agent/subjects", ask)).status).toBe(409);
    expect((await state()).subjects).toHaveLength(1);
  });

  it("takes at most three suggestions from the agent", async () => {
    const { service, home, titles } = await setup();
    const tool = agentTools(service).find((item) => item.definition.name === agentToolNames.suggest);
    const run = (count: number) =>
      tool?.run(
        { suggestions: Array.from({ length: count }, (_, index) => ({ title: `Task ${index}`, reason: "Because." })) },
        { conversationId: home } as Parameters<NonNullable<typeof tool>["run"]>[1],
      );
    expect(await run(4)).toMatchObject({ isError: true });
    expect(await run(3)).toMatchObject({ isError: false });
    expect(await titles()).toEqual(["Task 0", "Task 1", "Task 2"]);
    expect(await run(0)).toMatchObject({ isError: false });
    expect(await titles()).toEqual([]);
  });
});
