import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { AgentTheme, PersonalAgentState, defaultAgentSchedule, type AgentThemeDraft } from "@polen/shared";
import { createEngine, type Engine } from "../../app.ts";
import { testIdentity } from "../../auth/test-identity.ts";
import { openDatabase } from "../../db/client.ts";
import { MemoryKeyStore } from "../../keystore/key-store.ts";
import { agentContext } from "./tools.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let close: (() => void) | null = null;

afterEach(() => {
  close?.();
  close = null;
});

async function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-themes-"));
  const database = await openDatabase({ memory: true });
  const identity = testIdentity();
  const engine: Engine = await createEngine(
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
  return { call, state, service, home };
}

const clients = (subjectIds: string[]): AgentThemeDraft => ({
  name: "Clients",
  emoji: "🤝",
  instructions: "Always copy Ana.",
  subjectIds,
});

async function subjects(service: Awaited<ReturnType<typeof setup>>["service"], count: number) {
  const created = [];
  for (let index = 0; index < count; index += 1)
    created.push(await service.upsertSubject(null, { title: `Northwind ${index}`, state: "waiting" }));
  return created.map((subject) => subject.id);
}

describe("agent themes", () => {
  it("waits for enough subjects, suggests once and creates only what the person accepts", async () => {
    const { call, state, service, home } = await setup();
    const ids = await subjects(service, 4);
    expect(await service.shouldProposeThemes()).toBe(false);
    ids.push(...(await subjects(service, 1)));
    expect(await service.shouldProposeThemes()).toBe(true);

    await service.proposeThemes(home, [clients([ids[0] ?? "", ids[0] ?? "", "subj_missing"])]);
    const proposed = await state();
    expect(proposed.themes).toEqual([]);
    expect(proposed.themeProposal?.themes).toEqual([clients([ids[0] ?? ""])]);
    expect(await service.shouldProposeThemes()).toBe(false);
    await expect(service.proposeThemes(home, [clients([])])).rejects.toThrow("themes_already_proposed");

    const path = `/api/agent/theme-proposals/${proposed.themeProposal?.id}`;
    const accepted = await call("POST", path, {
      answer: "accept",
      themes: [{ ...clients([ids[0] ?? "", ids[1] ?? ""]), name: "Accounts" }],
    });
    expect(accepted.status).toBe(200);
    const after = await state();
    expect(after.themeProposal).toBeNull();
    expect(after.themes.map((theme) => [theme.name, theme.emoji, theme.instructions])).toEqual([
      ["Accounts", "🤝", "Always copy Ana."],
    ]);
    expect(after.subjects.filter((subject) => subject.themeId === after.themes[0]?.id)).toHaveLength(2);
    expect((await call("POST", path, { answer: "decline" })).status).toBe(409);
  });

  it("does not suggest again after the person declines", async () => {
    const { call, state, service, home } = await setup();
    const ids = await subjects(service, 5);
    await service.proposeThemes(home, [clients(ids)]);
    const proposal = (await state()).themeProposal;
    expect((await call("POST", `/api/agent/theme-proposals/${proposal?.id}`, { answer: "decline" })).status).toBe(200);
    expect((await state()).themeProposal).toBeNull();
    expect(await service.shouldProposeThemes()).toBe(false);
  });

  it("gives a theme its own conversation, and removing it frees its subjects until it is restored", async () => {
    const { call, state, service } = await setup();
    const [first = "", second = ""] = await subjects(service, 2);
    const created = await call("POST", "/api/agent/themes", clients([first]));
    expect(created.status).toBe(201);
    const { theme } = z.object({ theme: AgentTheme }).parse(await created.json());
    expect(await service.owns(theme.conversationId)).toBe(true);

    const inside = await service.upsertSubject(theme.conversationId, { title: "Wide World", state: "waiting" });
    expect(inside.themeId).toBe(theme.id);
    expect((await call("PATCH", `/api/agent/subjects/${second}`, { themeId: theme.id })).status).toBe(200);
    expect((await call("PATCH", `/api/agent/subjects/${second}`, { themeId: "theme_missing" })).status).toBe(404);
    expect((await call("PATCH", `/api/agent/themes/${theme.id}`, { emoji: "ok" })).status).toBe(400);
    expect((await call("PATCH", `/api/agent/themes/${theme.id}`, { emoji: "🇧🇷", name: "Accounts" })).status).toBe(200);

    expect((await call("DELETE", `/api/agent/themes/${theme.id}`)).status).toBe(200);
    const removed = await state();
    expect(removed.themes).toEqual([]);
    expect(removed.subjects).toHaveLength(3);
    expect(removed.subjects.every((subject) => subject.themeId === null)).toBe(true);

    expect((await call("POST", `/api/agent/themes/${theme.id}/restore`)).status).toBe(200);
    const restored = await state();
    expect(restored.themes[0]).toMatchObject({ name: "Accounts", emoji: "🇧🇷" });
    expect(restored.subjects.every((subject) => subject.themeId === theme.id)).toBe(true);
  });

  it("puts the person's instructions for each theme in front of the agent", async () => {
    const { service } = await setup();
    const theme = await service.createTheme(clients([]));
    const context = agentContext({
      timeZone: "America/Sao_Paulo",
      now: Date.parse("2026-12-07T12:00:00Z"),
      subjects: [],
      done: [],
      current: null,
      currentTheme: theme,
      themes: await service.themes(),
      proposeThemes: false,
      suggestions: [],
      dismissed: [],
      notes: [],
      reactions: [],
      outcomes: [],
      wakes: [],
      schedule: defaultAgentSchedule,
      notebook: { text: "", updatedAt: null },
      unsent: null,
    });
    expect(context).toContain("Always copy Ana.");
    expect(context).toContain("This conversation is the theme 🤝 Clients");
    expect(context).not.toContain("This conversation is Everything");
  });

  it("leaves the suggestion open when saving the themes fails halfway", async () => {
    const { call, state, service, home } = await setup();
    const ids = await subjects(service, 5);
    await service.proposeThemes(home, [clients(ids.slice(0, 2))]);
    const proposal = (await state()).themeProposal;
    const { repository } = service as unknown as {
      repository: { createConversation: (...args: unknown[]) => Promise<unknown> };
    };
    const create = repository.createConversation.bind(repository);
    let calls = 0;
    repository.createConversation = async (...args: unknown[]) => {
      calls += 1;
      if (calls === 2) throw new Error("disk full");
      return create(...args);
    };
    const path = `/api/agent/theme-proposals/${proposal?.id}`;
    const accept = { answer: "accept", themes: [clients([]), { ...clients([]), name: "Fair" }] };
    expect((await call("POST", path, accept)).status).toBe(500);
    expect((await state()).themes).toEqual([]);
    expect((await state()).themeProposal?.id).toBe(proposal?.id);
    expect((await call("POST", path, accept)).status).toBe(200);
    expect((await state()).themes.map((theme) => theme.name)).toEqual(["Clients", "Fair"]);
  });

  it("keeps the limit when many themes are created at once", async () => {
    const { state, service } = await setup();
    const results = await Promise.allSettled(Array.from({ length: 24 }, () => service.createTheme(clients([]))));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(20);
    expect((await state()).themes).toHaveLength(20);
  });

  it("undoes at once a change the agent saved for the person", async () => {
    const { call, state, service } = await setup();
    const theme = await service.createTheme(clients([]));
    await service.changeThemeForPerson(theme.conversationId, theme.id, { instructions: "Always copy Bruno." });
    const changed = await state();
    expect(changed.themes[0]?.instructions).toBe("Always copy Bruno.");
    expect(changed.done).toMatchObject([{ kind: "theme", text: "Clients", conversationId: theme.conversationId }]);
    expect((await call("PATCH", `/api/agent/done/${changed.done[0]?.id}`, { undone: true })).status).toBe(200);
    expect((await state()).themes[0]?.instructions).toBe("Always copy Ana.");
  });
});
