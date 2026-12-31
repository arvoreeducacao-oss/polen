import { afterEach, describe, expect, it } from "vitest";
import { projectToolNames, type ApprovalDecision } from "@polen/shared";
import type { ApprovalRequest } from "../../../approvals/service.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { organizeTools } from "./organize.ts";
import { ProjectRepository } from "./repository.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

async function setup(decision: ApprovalDecision = "allow_once", whileAsking: () => Promise<void> = async () => {}) {
  current = await testEngine();
  const { engine } = current;
  const { repository } = engine.services;
  const projects = new ProjectRepository(engine.database.db);
  const asked: ApprovalRequest[] = [];
  const tools = organizeTools({
    projects,
    approvals: {
      request: async (request) => {
        asked.push(request);
        await whileAsking();
        return decision;
      },
    },
  });
  const tool = (name: string) => tools.find((candidate) => candidate.definition.name === name) as ToolHandler;
  const run = (name: string, input: unknown) =>
    tool(name).run(input, { conversationId: "chat_here", signal: new AbortController().signal });
  const chat = async (title: string, extra: { kind?: "chat" | "code"; incognito?: boolean } = {}) => {
    const created = await repository.createConversation({
      kind: extra.kind ?? "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito: extra.incognito ?? false,
    });
    await repository.updateConversation(created.id, { title });
    return created.id;
  };
  const renewals = await projects.create({ name: "Renewals 2027", description: "", instructions: "" });
  return { projects, repository, asked, run, chat, renewals };
}

const idsIn = (output: string) => [...output.matchAll(/<chat id="([^"]+)"/g)].map((match) => match[1]);

describe("organize tools", () => {
  it("find chats by title and move them into a project after the person approves", async () => {
    const { repository, asked, run, chat, renewals } = await setup();
    const first = await chat("Renewals 2027 - Northwind pricing");
    const second = await chat("Renewals 2027 - discount table");
    await chat("Weekly report");
    await chat("Renewals 2027 - code", { kind: "code" });
    await chat("Renewals 2027 - private", { incognito: true });

    const listed = await run(projectToolNames.list, {});
    expect(listed.output).toContain(`id="${renewals.id}" name="Renewals 2027" chats="0"`);

    const found = await run(projectToolNames.find, { words: "renewals 2027", place: "outside_projects" });
    expect(idsIn(found.output).sort()).toEqual([first, second].sort());

    const moved = await run(projectToolNames.move, { chat_ids: [first, second, first], project_id: renewals.id });
    expect(moved.isError).toBe(false);
    expect(JSON.parse(moved.output)).toMatchObject({ moved: 2, skipped: 0, before: { none: [first, second] } });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.needsPerson).toBe(true);
    expect(asked[0]?.message).toEqual({
      key: "work.projects.approval.moveMany",
      params: { title: "Renewals 2027 - Northwind pricing", count: 2, project: "Renewals 2027" },
    });
    expect(asked[0]?.detail).toBe("Renewals 2027 - Northwind pricing\nRenewals 2027 - discount table");
    expect((await repository.getConversation(first))?.projectId).toBe(renewals.id);
    expect((await repository.getConversation(second))?.projectId).toBe(renewals.id);

    const inside = await run(projectToolNames.find, { place: "in_project", project_id: renewals.id });
    expect(idsIn(inside.output).sort()).toEqual([first, second].sort());
    const again = await run(projectToolNames.move, { chat_ids: [first], project_id: renewals.id });
    expect(again.isError).toBe(true);
    expect(asked).toHaveLength(1);

    const undone = await run(projectToolNames.move, { chat_ids: [first], project_id: null });
    expect(asked[1]?.message?.key).toBe("work.projects.approval.removeOne");
    expect(JSON.parse(undone.output)).toMatchObject({ moved: 1, before: { [renewals.id]: [first] } });
    expect((await repository.getConversation(first))?.projectId).toBeNull();
  });

  it("leave the chats where they are when the person says no", async () => {
    const { repository, run, chat, renewals } = await setup("deny");
    const id = await chat("Renewals 2027 - Northwind pricing");
    const denied = await run(projectToolNames.move, { chat_ids: [id], project_id: renewals.id });
    expect(denied.isError).toBe(true);
    expect((await repository.getConversation(id))?.projectId).toBeNull();
  });

  it("leave a chat where it is when it changed project while the person was deciding", async () => {
    let changeWhileAsking: () => Promise<void> = async () => {};
    const { projects, repository, run, chat, renewals } = await setup("allow_once", () => changeWhileAsking());
    const elsewhere = await projects.create({ name: "Support", description: "", instructions: "" });
    const steady = await chat("Renewals 2027 - Northwind pricing");
    const changing = await chat("Renewals 2027 - discount table");
    changeWhileAsking = () => repository.updateConversation(changing, { projectId: elsewhere.id });
    const moved = await run(projectToolNames.move, { chat_ids: [steady, changing], project_id: renewals.id });
    expect(JSON.parse(moved.output)).toMatchObject({
      moved: 1,
      changedWhileWaiting: [changing],
      before: { none: [steady] },
    });
    expect((await repository.getConversation(steady))?.projectId).toBe(renewals.id);
    expect((await repository.getConversation(changing))?.projectId).toBe(elsewhere.id);
  });

  it("move chats from different projects in one go and say where each came from", async () => {
    const { projects, repository, run, chat, renewals } = await setup();
    const support = await projects.create({ name: "Support", description: "", instructions: "" });
    const loose = await chat("Renewals 2027 - loose");
    const filed = await chat("Renewals 2027 - filed");
    await repository.updateConversation(filed, { projectId: support.id });
    const moved = await run(projectToolNames.move, { chat_ids: [loose, filed], project_id: renewals.id });
    expect(JSON.parse(moved.output)).toMatchObject({
      moved: 2,
      changedWhileWaiting: [],
      before: { none: [loose], [support.id]: [filed] },
    });
    expect((await repository.getConversation(loose))?.projectId).toBe(renewals.id);
    expect((await repository.getConversation(filed))?.projectId).toBe(renewals.id);
  });

  it("refuse an unknown project and chats that cannot move", async () => {
    const { asked, run, chat, renewals } = await setup();
    const code = await chat("Renewals 2027 - code", { kind: "code" });
    expect((await run(projectToolNames.move, { chat_ids: [code], project_id: "prj_missing" })).isError).toBe(true);
    expect((await run(projectToolNames.move, { chat_ids: [code], project_id: renewals.id })).isError).toBe(true);
    expect((await run(projectToolNames.find, { place: "in_project" })).isError).toBe(true);
    expect(asked).toHaveLength(0);
  });

  it("match a percent sign in a title literally", async () => {
    const { run, chat } = await setup();
    const discount = await chat("Renewals 10% off");
    await chat("Renewals 10 percent");
    const found = await run(projectToolNames.find, { words: "10%" });
    expect(idsIn(found.output)).toEqual([discount]);
  });
});
