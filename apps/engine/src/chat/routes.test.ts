import { afterEach, describe, expect, it } from "vitest";
import type { Conversation, ListedConversation, MessagePart } from "@polen/shared";
import { openDatabase, type DatabaseHandle } from "../db/client.ts";
import type { ChatService } from "./chat-service.ts";
import { ChatRepository } from "./repository.ts";
import { chatRoutes } from "./routes.ts";
import type { StreamHub } from "./stream-hub.ts";
import type { TurnRunner } from "./turn-runner.ts";

const handles: DatabaseHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
});

async function setup(titles: string[], hiddenCount: number) {
  const handle = await openDatabase({ memory: true });
  handles.push(handle);
  const repository = new ChatRepository(handle.db);
  const ids: string[] = [];
  for (const title of titles) {
    const conversation = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    await repository.updateConversation(conversation.id, { title });
    ids.push(conversation.id);
  }
  const hidden = new Set(ids.slice(0, hiddenCount));
  const app = chatRoutes({
    repository,
    service: {} as ChatService,
    hub: {} as StreamHub,
    runner: {} as TurnRunner,
    hiddenConversations: async () => hidden,
  });
  const search = async (query: string) => {
    const response = await app.request(`/search?q=${encodeURIComponent(query)}`);
    const body = (await response.json()) as { results: { conversation: Conversation }[] };
    return body.results.map((result) => result.conversation.title);
  };
  return { search };
}

describe("searching the person's chats", () => {
  it("leaves out the personal agent's own chats, as the lists do", async () => {
    const { search } = await setup(["Nightly notes", "Notes for Recife"], 1);
    expect(await search("notes")).toEqual(["Notes for Recife"]);
  });

  it("still fills the page when there are many hidden chats", async () => {
    const titles = Array.from({ length: 40 }, (_, index) => `Notes ${index}`);
    const { search } = await setup(titles, 20);
    const found = await search("notes");
    expect(found).toHaveLength(20);
    expect(found.every((title) => Number(title.split(" ")[1]) >= 20)).toBe(true);
  });
});

describe("opening a chat whose answer is starting", () => {
  async function open(options: { starting: boolean; running: boolean; answer: boolean }) {
    const handle = await openDatabase({ memory: true });
    handles.push(handle);
    const repository = new ChatRepository(handle.db);
    const { id } = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    if (options.answer) {
      await repository.insertMessage({
        conversationId: id,
        seq: 1,
        role: "assistant",
        parts: [],
        status: "streaming",
        model: null,
        modelLabel: null,
        connectionLabel: null,
        compareGroup: null,
      });
    }
    const app = chatRoutes({
      repository,
      service: { isStarting: () => options.starting } as unknown as ChatService,
      hub: {} as StreamHub,
      runner: { isRunning: () => options.running } as unknown as TurnRunner,
      waitingMac: () => null,
    });
    const response = await app.request(`/${id}`);
    return ((await response.json()) as { running: boolean }).running;
  }

  it("says it is working as soon as the answer is there, before the model is called", async () => {
    expect(await open({ starting: true, running: false, answer: true })).toBe(true);
  });

  it("waits for the answer to be there, so a message that is refused leaves nothing working", async () => {
    expect(await open({ starting: true, running: false, answer: false })).toBe(false);
  });

  it("says it is working while the model answers, and not after", async () => {
    expect(await open({ starting: false, running: true, answer: true })).toBe(true);
    expect(await open({ starting: false, running: false, answer: true })).toBe(false);
  });
});

describe("listing the chats at a glance", () => {
  async function list(query: string) {
    const handle = await openDatabase({ memory: true });
    handles.push(handle);
    const repository = new ChatRepository(handle.db);
    const answered = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const fresh = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const say = (seq: number, role: "user" | "assistant", parts: MessagePart[]) =>
      repository.insertMessage({
        conversationId: answered.id,
        seq,
        role,
        parts,
        status: "done",
        model: null,
        modelLabel: null,
        connectionLabel: null,
        compareGroup: null,
      });
    await say(1, "user", [{ type: "text", text: "Can you read the budget?" }]);
    await say(2, "assistant", [{ type: "text", text: "An older answer." }]);
    await say(3, "user", [{ type: "text", text: "And the freight?" }]);
    await say(4, "assistant", [{ type: "text", text: "**The difference** is in the freight.\n\nMore." }]);
    const app = chatRoutes({
      repository,
      service: { isStarting: (id: string) => id === fresh.id } as unknown as ChatService,
      hub: {} as StreamHub,
      runner: { isRunning: () => false } as unknown as TurnRunner,
    });
    const response = await app.request(`/${query}`);
    const { conversations } = (await response.json()) as { conversations: ListedConversation[] };
    const glanceOf = (id: string) => conversations.find((conversation) => conversation.id === id)?.glance;
    return { answered: glanceOf(answered.id), fresh: glanceOf(fresh.id), count: conversations.length };
  }

  it("brings the first line of the last answer and who is working", async () => {
    const { answered, fresh } = await list("?glance=true");
    expect(answered).toEqual({ line: "The difference is in the freight.", running: false });
    expect(fresh).toEqual({ line: null, running: true });
  });

  it("reads the chosen answer of a comparison, even when it has no words yet", async () => {
    const handle = await openDatabase({ memory: true });
    handles.push(handle);
    const repository = new ChatRepository(handle.db);
    const { id } = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const answer = (parts: MessagePart[]) =>
      repository.insertMessage({
        conversationId: id,
        seq: 2,
        role: "assistant",
        parts,
        status: "done",
        model: null,
        modelLabel: null,
        connectionLabel: null,
        compareGroup: "cmp_1",
      });
    const written = await answer([{ type: "text", text: "The left one." }]);
    const silent = await answer([]);
    expect((await repository.lastAnswerLines([id])).get(id)).toBe("The left one.");
    await repository.chooseInGroup(id, "cmp_1", silent.id);
    expect((await repository.lastAnswerLines([id])).has(id)).toBe(false);
    await repository.chooseInGroup(id, "cmp_1", written.id);
    expect((await repository.lastAnswerLines([id])).get(id)).toBe("The left one.");
  });

  it("stays as light as before when nobody asks for it", async () => {
    const { answered, fresh, count } = await list("");
    expect(count).toBe(2);
    expect(answered).toBeUndefined();
    expect(fresh).toBeUndefined();
  });
});
