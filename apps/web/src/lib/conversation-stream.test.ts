import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Approval, Conversation, Message, StreamEvent } from "@polen/shared";
import { api } from "./api.ts";
import {
  applyEvent,
  keepStreamOnlyState,
  loadConversationKeepingStreamState,
  mergeSentMessages,
  referencesMissingMessage,
  streamSilenceLimitMs,
  subscribeToConversation,
  type ConversationState,
  type LivePreview,
} from "./conversation-stream.ts";
import { pendingView } from "./pending-turn.ts";
import { keys } from "./queries.ts";

class FakeEventSource {
  static opened: FakeEventSource[] = [];
  onmessage: ((message: { data: string }) => void) | null = null;
  closed = false;
  readonly url: string;
  private readonly listeners = new Map<string, (() => void)[]>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.opened.push(this);
  }

  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  close() {
    this.closed = true;
  }

  send(event: unknown) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
}

const conversation: Conversation = {
  id: "chat_1",
  title: "Running shoes",
  kind: "chat",
  projectId: null,
  model: null,
  effort: null,
  pinned: false,
  incognito: false,
  archivedAt: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const reply: Message = {
  id: "msg_1",
  conversationId: "chat_1",
  role: "assistant",
  parts: [{ type: "text", text: "" }],
  model: null,
  modelLabel: null,
  connectionLabel: null,
  status: "streaming",
  errorCode: null,
  usage: null,
  compareGroup: null,
  chosen: null,
  feedback: null,
  createdAt: "2026-01-01T00:00:00Z",
};

const question: Message = { ...reply, id: "msg_0", role: "user", status: "done", parts: [] };

function replyText(client: QueryClient): string {
  const part = client.getQueryData<ConversationState>(keys.conversation("chat_1"))?.messages[0]?.parts[0];
  return part?.type === "text" ? part.text : "";
}

describe("conversation stream", () => {
  let client: QueryClient;

  beforeEach(() => {
    FakeEventSource.opened = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    client = new QueryClient();
    client.setQueryData<ConversationState>(keys.conversation("chat_1"), {
      conversation,
      messages: [reply],
      running: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const conversationInvalidated = () => client.getQueryState(keys.conversation("chat_1"))?.isInvalidated ?? false;

  it("shares one connection between every screen that shows the chat, so each piece of text lands once", () => {
    const releaseScreen = subscribeToConversation("chat_1", client);
    const releaseThread = subscribeToConversation("chat_1", client);
    expect(FakeEventSource.opened).toHaveLength(1);

    FakeEventSource.opened[0]?.send({ type: "delta", messageId: "msg_1", index: 0, text: "**Sky Tokyo**" });
    FakeEventSource.opened[0]?.send({ type: "delta", messageId: "msg_1", index: 0, text: " wins." });
    expect(replyText(client)).toBe("**Sky Tokyo** wins.");

    releaseScreen();
    releaseScreen();
    expect(FakeEventSource.opened[0]?.closed).toBe(false);
    releaseThread();
    expect(FakeEventSource.opened[0]?.closed).toBe(true);
  });

  it("turns the chat into a chat with a folder as soon as Pólen opens the chat's own folder", () => {
    subscribeToConversation("chat_1", client);
    const opening = {
      type: "tool" as const,
      id: "call_1",
      name: "mcp__moss__start_code_work",
      title: null,
      input: { reason: "count churn" },
      output: null,
    };
    FakeEventSource.opened[0]?.send({
      type: "part",
      messageId: "msg_1",
      index: 1,
      part: { ...opening, status: "running" },
    });
    expect(client.getQueryData<ConversationState>(keys.conversation("chat_1"))?.conversation.kind).toBe("chat");
    FakeEventSource.opened[0]?.send({
      type: "part",
      messageId: "msg_1",
      index: 1,
      part: { ...opening, status: "done" },
    });
    expect(client.getQueryData<ConversationState>(keys.conversation("chat_1"))?.conversation.kind).toBe("code");
  });

  it("refreshes the projects and the chat list once Pólen moves chats", () => {
    client.setQueryData(["projects"], { projects: [] });
    subscribeToConversation("chat_1", client);
    const moving = {
      type: "tool" as const,
      id: "call_1",
      name: "move_chats_to_project",
      title: null,
      input: { chat_ids: ["chat_2"], project_id: "prj_1" },
      output: null,
    };
    FakeEventSource.opened[0]?.send({
      type: "part",
      messageId: "msg_1",
      index: 1,
      part: { ...moving, status: "running" },
    });
    expect(client.getQueryState(["projects"])?.isInvalidated).toBe(false);
    FakeEventSource.opened[0]?.send({
      type: "part",
      messageId: "msg_1",
      index: 1,
      part: { ...moving, status: "done" },
    });
    expect(client.getQueryState(["projects"])?.isInvalidated).toBe(true);
  });

  it("asks for the chat again when the text of an answer it never saw arrives", () => {
    subscribeToConversation("chat_1", client);
    FakeEventSource.opened[0]?.send({ type: "delta", messageId: "msg_1", index: 0, text: "Known" });
    expect(conversationInvalidated()).toBe(false);

    FakeEventSource.opened[0]?.send({ type: "delta", messageId: "msg_2", index: 0, text: "Lost" });
    expect(conversationInvalidated()).toBe(true);
  });

  it("asks for the chat again once an answer ends, so the screen shows what the server kept", async () => {
    subscribeToConversation("chat_1", client);
    FakeEventSource.opened[0]?.send({ type: "done", messageId: "msg_1", status: "done", errorCode: null });
    const state = client.getQueryData<ConversationState>(keys.conversation("chat_1"));
    expect(state?.messages[0]?.status).toBe("done");
    expect(state?.running).toBe(false);
    await vi.waitFor(() => expect(conversationInvalidated()).toBe(true));
  });

  it("reconnects when the server goes quiet, and keeps the connection while pings arrive", () => {
    vi.useFakeTimers();
    const release = subscribeToConversation("chat_1", client);
    vi.advanceTimersByTime(streamSilenceLimitMs - 1);
    FakeEventSource.opened[0]?.emit("ping");
    vi.advanceTimersByTime(streamSilenceLimitMs - 1);
    expect(FakeEventSource.opened).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(FakeEventSource.opened[0]?.closed).toBe(true);
    expect(FakeEventSource.opened).toHaveLength(2);

    FakeEventSource.opened[1]?.emit("ready");
    expect(conversationInvalidated()).toBe(true);

    release();
    expect(FakeEventSource.opened[1]?.closed).toBe(true);
    vi.advanceTimersByTime(streamSilenceLimitMs * 2);
    expect(FakeEventSource.opened).toHaveLength(2);
  });

  it("opens a new connection when the chat is shown again after every screen left it", () => {
    subscribeToConversation("chat_1", client)();
    subscribeToConversation("chat_1", client)();
    expect(FakeEventSource.opened).toHaveLength(2);
    expect(FakeEventSource.opened.every((source) => source.closed)).toBe(true);
  });
});

describe("live artifact previews", () => {
  const base: ConversationState = { conversation, messages: [reply], running: true };
  const preview = (content: string, artifactId: string | null = "art_plan") => ({
    artifactId,
    kind: "document" as const,
    title: "Northwind launch plan",
    baseVersion: artifactId ? 3 : null,
    content,
    focus: "b1",
    activity: { code: "writing_section" as const, current: 1, total: null },
  });
  const event = (
    toolCallId: string,
    body: Pick<Extract<StreamEvent, { type: "artifact_preview" }>, "preview" | "result">,
  ): StreamEvent => ({ type: "artifact_preview", messageId: "msg_1", toolCallId, ...body });

  it("keeps the latest partial content of each tool call", () => {
    let state = applyEvent(base, event("call_1", { preview: preview("Draft"), result: null }));
    state = applyEvent(state, event("call_1", { preview: preview("Draft two"), result: null }));
    expect(state.previews).toHaveLength(1);
    expect(state.previews?.[0]?.preview.content).toBe("Draft two");
  });

  it("keeps a finished preview until its version shows, and drops one that failed", () => {
    let state = applyEvent(base, event("call_1", { preview: preview("Draft"), result: null }));
    state = applyEvent(state, event("call_1", { preview: null, result: { artifactId: "art_plan", version: 4 } }));
    expect(state.previews?.[0]).toMatchObject({ result: { artifactId: "art_plan", version: 4 } });
    state = applyEvent(state, event("call_2", { preview: preview("Next", null), result: null }));
    state = applyEvent(state, event("call_2", { preview: null, result: null }));
    expect(state.previews?.map((entry) => entry.toolCallId)).toEqual(["call_1"]);
  });

  it("replaces a finished preview of the same artifact when the next edit starts", () => {
    let state = applyEvent(base, event("call_1", { preview: preview("One"), result: null }));
    state = applyEvent(state, event("call_1", { preview: null, result: { artifactId: "art_plan", version: 4 } }));
    state = applyEvent(state, event("call_2", { preview: preview("Two"), result: null }));
    expect(state.previews?.map((entry) => entry.toolCallId)).toEqual(["call_2"]);
  });

  it("drops a message taken back from the queue", () => {
    const withMessage = { ...base, messages: [reply, { ...reply, id: "msg_queued", role: "user" as const }] };
    const state = applyEvent(withMessage, { type: "message_removed", messageId: "msg_queued" });
    expect(state.messages.map((message) => message.id)).toEqual([reply.id]);
  });

  it("forgets the previews that never finished when the answer ends", () => {
    let state = applyEvent(base, event("call_1", { preview: preview("Draft"), result: null }));
    state = applyEvent(state, { type: "done", messageId: "msg_1", status: "stopped", errorCode: null });
    expect(state.previews).toEqual([]);
  });
});

describe("a Mac asking for a yes", () => {
  it("shows which Mac the chat waits for and clears it once the person answers there", () => {
    const base: ConversationState = { conversation, messages: [reply], running: true };
    const mac = { id: "dev_aaaaaaaaaaaaaaaa", name: "Iara's MacBook" };

    const waiting = applyEvent(base, { type: "mac_waiting", mac });
    const answered = applyEvent(waiting, { type: "mac_waiting", mac: null });

    expect(waiting.macWaiting).toEqual(mac);
    expect(answered.macWaiting).toBeNull();
    expect(answered.messages).toEqual(base.messages);
  });
});

describe("events for a message the screen does not have", () => {
  const base: ConversationState = { conversation, messages: [reply], running: true };

  it("flags text, parts, usage and the end of an unknown answer, and nothing else", () => {
    expect(referencesMissingMessage(base, { type: "delta", messageId: "msg_2", index: 0, text: "Hi" })).toBe(true);
    expect(referencesMissingMessage(base, { type: "done", messageId: "msg_2", status: "done", errorCode: null })).toBe(
      true,
    );
    expect(referencesMissingMessage(base, { type: "delta", messageId: "msg_1", index: 0, text: "Hi" })).toBe(false);
    expect(
      referencesMissingMessage(base, { type: "title", conversationId: "chat_1", title: "Northwind rollout" }),
    ).toBe(false);
  });
});

describe("merging the messages a send returned", () => {
  it("adds the turn when the stream never delivered it, so the working row can end", () => {
    const base: ConversationState = { conversation, messages: [], running: false };
    const merged = mergeSentMessages(base, [question, reply]);
    expect(merged.messages.map((message) => message.id)).toEqual(["msg_0", "msg_1"]);
    expect(merged.running).toBe(true);
  });

  it("keeps the streamed text of an answer that already arrived and never duplicates it", () => {
    const streamed: Message = { ...reply, parts: [{ type: "text", text: "Northwind ships on Friday." }] };
    const base: ConversationState = { conversation, messages: [streamed], running: true };
    const merged = mergeSentMessages(base, [question, reply]);
    expect(merged.messages).toEqual([question, streamed]);
  });

  it("leaves the state alone when every message is already there", () => {
    const base: ConversationState = { conversation, messages: [question, reply], running: true };
    expect(mergeSentMessages(base, [question, reply])).toBe(base);
  });
});

type ServerState = Awaited<ReturnType<typeof api.conversation>>;

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("a turn ends on what the server kept", () => {
  const answering: Message = { ...reply, parts: [{ type: "text", text: "Northwind" }] };
  const answered: Message = { ...reply, status: "done", parts: [{ type: "text", text: "Northwind ships on Friday." }] };
  const serverState = (messages: Message[], running: boolean): ServerState => ({
    conversation,
    messages,
    versions: [],
    running,
    macWaiting: null,
  });
  const firstTurn = { conversationId: "chat_1", text: "When does Northwind ship?", after: 0 };
  let client: QueryClient;
  let loads: ReturnType<typeof deferred<ServerState>>[];
  let stopObserving: () => void;

  const stream = () => FakeEventSource.opened[FakeEventSource.opened.length - 1];
  const shown = () => client.getQueryData<ConversationState>(keys.conversation("chat_1"));
  const openChat = () => {
    const observer = new QueryObserver(client, {
      queryKey: keys.conversation("chat_1"),
      queryFn: () => loadConversationKeepingStreamState("chat_1", client),
      retryOnMount: false,
    });
    stopObserving = observer.subscribe(() => undefined);
    return subscribeToConversation("chat_1", client);
  };
  const finishTurn = () => {
    stream()?.send({ type: "message", message: answered });
    stream()?.send({ type: "done", messageId: "msg_1", status: "done", errorCode: null });
  };

  beforeEach(() => {
    FakeEventSource.opened = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    loads = [];
    vi.spyOn(api, "conversation").mockImplementation(() => {
      const load = deferred<ServerState>();
      loads.push(load);
      return load.promise;
    });
  });

  afterEach(() => {
    stopObserving();
    client.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("ends the first turn of a new chat even when every event arrives before the chat loads", async () => {
    openChat();
    stream()?.send({ type: "message", message: question });
    stream()?.send({ type: "message", message: reply });
    stream()?.send({ type: "delta", messageId: "msg_1", index: 0, text: "Northwind" });
    finishTurn();
    await vi.waitFor(() => expect(loads).toHaveLength(2));

    loads[0]?.resolve(serverState([], false));
    loads[1]?.resolve(serverState([question, answered], false));

    await vi.waitFor(() => expect(shown()?.messages).toEqual([question, answered]));
    expect(shown()?.running).toBe(false);
    expect(pendingView(shown()?.messages ?? [], "chat_1", firstTurn).waiting).toBe(false);
  });

  it("never lets a reload that started before the answer ended bring back the older state", async () => {
    openChat();
    loads[0]?.resolve(serverState([question, reply], true));
    await vi.waitFor(() => expect(shown()?.running).toBe(true));

    stream()?.emit("ready");
    await vi.waitFor(() => expect(loads).toHaveLength(2));
    stream()?.send({ type: "delta", messageId: "msg_1", index: 0, text: "Northwind" });
    finishTurn();
    await vi.waitFor(() => expect(loads).toHaveLength(3));

    loads[1]?.resolve(serverState([question, answering], true));
    loads[2]?.resolve(serverState([question, answered], false));

    await vi.waitFor(() => expect(shown()?.messages).toEqual([question, answered]));
    expect(shown()?.running).toBe(false);
  });

  it("picks up the finished answer after the stream went quiet", async () => {
    vi.useFakeTimers();
    openChat();
    loads[0]?.resolve(serverState([question, answering], true));
    await vi.waitFor(() => expect(shown()?.running).toBe(true));

    await vi.advanceTimersByTimeAsync(streamSilenceLimitMs);
    expect(FakeEventSource.opened).toHaveLength(2);
    stream()?.emit("ready");
    await vi.waitFor(() => expect(loads).toHaveLength(2));
    loads[1]?.resolve(serverState([question, answered], false));

    await vi.waitFor(() => expect(shown()?.messages).toEqual([question, answered]));
    expect(shown()?.running).toBe(false);
  });

  it("leaves a second answer alone while it is still streaming, and reloads once both end", async () => {
    const second: Message = { ...reply, id: "msg_2" };
    openChat();
    loads[0]?.resolve(serverState([question, reply, second], true));
    await vi.waitFor(() => expect(shown()?.messages).toHaveLength(3));

    stream()?.send({ type: "done", messageId: "msg_1", status: "done", errorCode: null });
    stream()?.send({ type: "delta", messageId: "msg_2", index: 0, text: "Sky Tokyo" });
    await Promise.resolve();
    expect(loads).toHaveLength(1);
    expect(shown()?.messages[2]?.parts[0]).toEqual({ type: "text", text: "Sky Tokyo" });

    stream()?.send({ type: "done", messageId: "msg_2", status: "done", errorCode: null });
    await vi.waitFor(() => expect(loads).toHaveLength(2));
  });

  it("keeps the approvals and finished previews the stream sent when the chat reloads", async () => {
    const decided: Approval = {
      id: "apr_1",
      conversationId: "chat_1",
      messageId: "msg_1",
      kind: "tool",
      title: "Send the Northwind report",
      detail: "",
      source: "moss",
      status: "allowed",
      decision: "allow_once",
      sessionAllowed: false,
      createdAt: "2026-01-01T00:00:00Z",
    };
    openChat();
    loads[0]?.resolve(serverState([question, reply], true));
    await vi.waitFor(() => expect(shown()?.running).toBe(true));
    stream()?.send({ type: "approval", approval: decided });
    const draft = {
      artifactId: "art_plan",
      kind: "document" as const,
      title: "Northwind launch plan",
      baseVersion: 3,
      content: "Launch on Friday",
      focus: null,
      activity: null,
    };
    stream()?.send({
      type: "artifact_preview",
      messageId: "msg_1",
      toolCallId: "call_1",
      preview: draft,
      result: null,
    });
    stream()?.send({
      type: "artifact_preview",
      messageId: "msg_1",
      toolCallId: "call_1",
      preview: null,
      result: { artifactId: "art_plan", version: 4 },
    });

    finishTurn();
    await vi.waitFor(() => expect(loads).toHaveLength(2));
    loads[1]?.resolve(serverState([question, answered], false));

    await vi.waitFor(() => expect(shown()?.messages).toEqual([question, answered]));
    expect(shown()?.approvals).toEqual([decided]);
    expect(shown()?.previews).toEqual([
      { toolCallId: "call_1", messageId: "msg_1", preview: draft, result: { artifactId: "art_plan", version: 4 } },
    ]);
  });
});

describe("state that only the stream knows", () => {
  const approval = (id: string, status: Approval["status"]): Approval => ({
    id,
    conversationId: "chat_1",
    messageId: "msg_1",
    kind: "tool",
    title: "Send the Northwind report",
    detail: "",
    source: "moss",
    status,
    decision: status === "pending" ? null : "allow_once",
    sessionAllowed: false,
    createdAt: "2026-01-01T00:00:00Z",
  });
  const preview = (toolCallId: string, messageId: string, finished: boolean): LivePreview => ({
    toolCallId,
    messageId,
    preview: {
      artifactId: "art_plan",
      kind: "document",
      title: "Northwind launch plan",
      baseVersion: 3,
      content: "Draft",
      focus: null,
      activity: null,
    },
    result: finished ? { artifactId: "art_plan", version: 4 } : null,
  });
  const cached: ConversationState = {
    conversation,
    messages: [reply],
    running: true,
    approvals: [approval("apr_pending", "pending"), approval("apr_done", "allowed")],
    previews: [preview("call_done", "msg_1", true), preview("call_writing", "msg_1", false)],
  };

  it("survives a reload while the answer is still running", () => {
    const kept = keepStreamOnlyState({ conversation, messages: [reply], running: true }, cached);
    expect(kept.approvals).toEqual(cached.approvals);
    expect(kept.previews).toEqual(cached.previews);
  });

  it("drops what can no longer be pending once the server says the answer ended", () => {
    const finished: Message = { ...reply, status: "done" };
    const kept = keepStreamOnlyState({ conversation, messages: [finished], running: false }, cached);
    expect(kept.approvals?.map((entry) => entry.id)).toEqual(["apr_done"]);
    expect(kept.previews?.map((entry) => entry.toolCallId)).toEqual(["call_done"]);
  });

  it("returns the loaded state untouched when nothing was cached", () => {
    const loaded: ConversationState = { conversation, messages: [reply], running: true };
    expect(keepStreamOnlyState(loaded, undefined)).toBe(loaded);
  });
});
