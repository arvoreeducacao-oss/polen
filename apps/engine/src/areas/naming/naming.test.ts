import { afterEach, describe, expect, it } from "vitest";
import { nameConversationToolName, type StreamEvent } from "@polen/shared";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { nameConversationTool, namingInstructions, registerConversationNaming } from "./index.ts";
import type { AreaContext } from "../context.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

async function setup() {
  current = await testEngine();
  const { repository, hub } = current.engine.services;
  const tool = nameConversationTool({ repository, hub });
  const chat = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
  const events: StreamEvent[] = [];
  hub.subscribe(chat.id, (event) => events.push(event));
  const name = (title: string) =>
    tool.run({ title }, { conversationId: chat.id, signal: new AbortController().signal });
  return { engine: current, repository, chat, events, name };
}

describe("naming a chat", () => {
  it("names the chat and renames it when the subject changes, telling the open screens", async () => {
    const { repository, chat, events, name } = await setup();
    expect(await name("Northwind seat forecast")).toEqual({
      output: 'Named the chat "Northwind seat forecast".',
      isError: false,
    });
    expect((await repository.getConversation(chat.id))?.title).toBe("Northwind seat forecast");
    expect(await name("Northwind seat forecast")).toEqual({
      output: 'The chat is already named "Northwind seat forecast".',
      isError: false,
    });
    await name("Hiring plan for the Lisbon office");
    expect((await repository.getConversation(chat.id))?.title).toBe("Hiring plan for the Lisbon office");
    expect(events).toContainEqual({
      type: "title",
      conversationId: chat.id,
      title: "Hiring plan for the Lisbon office",
    });
  });

  it("keeps a name the person gave through the app", async () => {
    const { engine, repository, chat, name } = await setup();
    const renamed = await engine.send(`/api/conversations/${chat.id}`, "PATCH", { title: "Board prep" });
    expect(renamed.status).toBe(200);
    expect(await repository.titleByPerson(chat.id)).toBe(true);
    expect(await name("Quarterly numbers")).toEqual({
      output: 'The person named this chat "Board prep". The name stays.',
      isError: false,
    });
    expect((await repository.getConversation(chat.id))?.title).toBe("Board prep");
  });

  it("does not count pinning or archiving as the person naming the chat", async () => {
    const { engine, repository, chat } = await setup();
    await engine.send(`/api/conversations/${chat.id}`, "PATCH", { pinned: true });
    expect(await repository.titleByPerson(chat.id)).toBe(false);
  });

  it("refuses a name with no words in it", async () => {
    const { name } = await setup();
    expect((await name("**")).isError).toBe(true);
  });

  it("offers the tool in chats only, with the instruction to use it when the subject changes", async () => {
    const { engine, repository, chat } = await setup();
    const code = await repository.createConversation({ kind: "code", projectId: null, model: null, effort: null });
    const [contributor] = registerConversationNaming({
      repository,
      hub: engine.engine.services.hub,
    } as unknown as AreaContext).contributors;
    const request = { webSearch: false, research: false };
    const offered = await contributor!(chat.id, request);
    expect(offered.tools.map((tool) => tool.definition.name)).toEqual([nameConversationToolName]);
    expect(offered.instructions).toEqual(namingInstructions);
    expect(namingInstructions[0]).toContain("moves on to a different subject");
    expect((await contributor!(code.id, request)).tools).toEqual([]);
  });
});
