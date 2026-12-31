import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentToolNames, type Connection, type Effort, type ModelOption, type ModelSelection } from "@polen/shared";
import type { ConnectionService } from "../connections/service.ts";
import { openDatabase } from "../db/client.ts";
import { FileService } from "../files/service.ts";
import type { ProviderAdapter, ProviderEvent, ProviderRequest } from "../providers/types.ts";
import { ToolBridge } from "../tools/bridge.ts";
import { UsageRecorder } from "../usage/recorder.ts";
import { ChatService, headline, observedTool } from "./chat-service.ts";
import { buildTurns } from "./history.ts";
import { ChatRepository } from "./repository.ts";
import { StreamHub } from "./stream-hub.ts";
import { TurnRunner, type ToolHandler } from "./turn-runner.ts";

describe("headline", () => {
  it("keeps short first lines", () => {
    expect(headline("Plan the offsite\nwith details")).toBe("Plan the offsite");
  });

  it("cuts long lines at a word", () => {
    const title = headline("Compare our refund policy with what the top five competitors offer for annual plans");
    expect(title.length).toBeLessThanOrEqual(61);
    expect(title.endsWith("…")).toBe(true);
  });

  it("leaves hidden keys out", () => {
    expect(headline("use this key [hidden secret #sec_k7f3a9c21e5b84d0 openai] for the reviews")).toBe(
      "use this key for the reviews",
    );
  });

  it("drops markdown marks", () => {
    expect(headline("## **Churn** by plan")).toBe("Churn by plan");
  });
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

async function setup(
  options: {
    rememberModel?: (selection: ModelSelection) => Promise<void>;
    listed?: Connection[];
    efforts?: Effort[];
  } = {},
) {
  const { db } = await openDatabase({ memory: true });
  let answers = 0;
  const requests: ProviderRequest[] = [];
  const model: ModelOption = options.efforts
    ? { ...option, efforts: options.efforts, defaultEffort: "medium" }
    : option;
  const adapter: ProviderAdapter = {
    runsOwnTools: false,
    async *stream(request): AsyncGenerator<ProviderEvent> {
      requests.push(request);
      answers += 1;
      yield { type: "text", text: answers === 1 ? "Here are three ideas for the offsite." : `Answer ${answers}` };
      yield { type: "stop", reason: "end" };
    },
    listModels: async () => [],
    check: async () => ({ ok: true, account: null }),
  };
  const connections = {
    findModel: async () => model,
    get: async () => ({ id: "con_test", provider: "custom", baseUrl: null, label: "Test key" }),
    adapterFor: () => adapter,
    list: async () => options.listed ?? [],
    models: async () => [model],
    clearExpiredLimits: async () => undefined,
  } as unknown as ConnectionService;
  const repository = new ChatRepository(db);
  const hub = new StreamHub();
  const files = new FileService({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-chat-")) });
  const runner = new TurnRunner({
    repository,
    connections,
    files,
    hub,
    usage: new UsageRecorder(db),
    bridge: new ToolBridge(),
    baseUrl: () => "http://127.0.0.1:0",
  });
  const chat = new ChatService({
    repository,
    connections,
    files,
    hub,
    runner,
    autoSwitch: async () => false,
    ...(options.rememberModel ? { rememberModel: options.rememberModel } : {}),
  });
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: { connectionId: "con_test", modelId: "test-small" },
    effort: null,
  });
  const send = (text: string, extra: { effort?: Effort | null } = {}) =>
    chat.send(conversation.id, {
      text,
      attachmentIds: [],
      ...(extra.effort !== undefined ? { effort: extra.effort } : {}),
      tools: { webSearch: false, research: false },
    });
  const titles: string[] = [];
  hub.subscribe(conversation.id, (event) => {
    if (event.type === "title") titles.push(event.title);
  });
  const titleAfter = async (count: number) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (titles.length >= count) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return (await repository.getConversation(conversation.id))?.title;
  };
  const settled = async () => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const current = await repository.listMessages(conversation.id);
      if (current.length > 0 && current.every((message) => message.status !== "streaming")) return current;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("the turn did not finish");
  };
  return { chat, repository, conversation, send, titleAfter, titles, settled, requests };
}

const textOf = (message: { parts: { type: string; text?: string }[] }) =>
  message.parts.map((part) => (part.type === "text" ? (part.text ?? "") : "")).join("");

describe("ChatService titles", () => {
  it("names the chat from the first line, then takes the title writer's version", async () => {
    const { chat, send, titleAfter, titles } = await setup();
    const seen: { question: string; answer: string }[] = [];
    chat.setTitleWriter(async (input) => {
      seen.push({ question: input.question, answer: input.answer });
      return '"Offsite ideas."';
    });

    await send("Can you help me plan the team offsite in March?");

    expect(await titleAfter(2)).toBe("Offsite ideas");
    expect(titles).toEqual(["Can you help me plan the team offsite in March?", "Offsite ideas"]);
    expect(seen).toEqual([
      {
        question: "Can you help me plan the team offsite in March?",
        answer: "Here are three ideas for the offsite.",
      },
    ]);
  });

  it("keeps the first title when the writer gives nothing or fails", async () => {
    const { chat, send, titleAfter } = await setup();
    chat.setTitleWriter(async () => {
      throw new Error("offline");
    });

    await send("Plan the offsite");

    expect(await titleAfter(1)).toBe("Plan the offsite");
  });

  it("does not overwrite a title the person changed in the meantime", async () => {
    const { chat, repository, conversation, send, titleAfter } = await setup();
    chat.setTitleWriter(async () => {
      await repository.updateConversation(conversation.id, { title: "My offsite" });
      return "Offsite ideas";
    });

    await send("Plan the offsite");
    await titleAfter(1);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect((await repository.getConversation(conversation.id))?.title).toBe("My offsite");
  });
});

describe("archived chats", () => {
  it("leave the list, show in the archived list and come back when the person writes", async () => {
    const { repository, conversation, send, titleAfter } = await setup();
    const other = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });

    await repository.updateConversation(conversation.id, { archived: true });

    const recent = await repository.listConversations({ kind: "chat", limit: 10 });
    const archived = await repository.listConversations({ kind: "chat", archived: true, limit: 10 });
    expect(recent.map((item) => item.id)).toEqual([other.id]);
    expect(archived.map((item) => item.id)).toEqual([conversation.id]);
    expect(archived[0]?.archivedAt).not.toBeNull();

    await send("Back to this one");
    await titleAfter(1);

    expect((await repository.getConversation(conversation.id))?.archivedAt).toBeNull();
    expect(await repository.listConversations({ kind: "chat", archived: true, limit: 10 })).toEqual([]);
  });

  it("can be brought back by hand", async () => {
    const { repository, conversation } = await setup();
    await repository.updateConversation(conversation.id, { archived: true });

    await repository.updateConversation(conversation.id, { archived: false });

    expect((await repository.getConversation(conversation.id))?.archivedAt).toBeNull();
  });
});

describe("message versions", () => {
  it("keeps the old exchange when the person edits a message and lets them switch back", async () => {
    const { chat, repository, conversation, send, settled } = await setup();
    await send("Plan the offsite");
    const [question] = await settled();

    await chat.edit(conversation.id, question!.id, "Plan the offsite in Lisbon");
    const edited = await settled();
    const [group] = await repository.visibleVersions(conversation.id);

    expect(edited.map(textOf)).toEqual(["Plan the offsite in Lisbon", "Answer 2"]);
    expect(group).toMatchObject({ anchorSeq: 0, role: "user", index: 1, count: 2, messageId: edited[0]?.id });

    await chat.switchVersion(conversation.id, group!.id, 0);
    expect((await repository.listMessages(conversation.id)).map(textOf)).toEqual([
      "Plan the offsite",
      "Here are three ideas for the offsite.",
    ]);
    expect((await repository.visibleVersions(conversation.id))[0]).toMatchObject({ index: 0, count: 2 });
  });

  it("keeps earlier answers as versions of the reply when retrying", async () => {
    const { chat, repository, conversation, send, settled } = await setup();
    await send("Plan the offsite");
    const [question, answer] = await settled();

    await chat.retry(conversation.id, answer!.id);
    const retried = await settled();

    expect(retried[0]?.id).toBe(question!.id);
    expect(retried.map(textOf)).toEqual(["Plan the offsite", "Answer 2"]);
    expect(await repository.visibleVersions(conversation.id)).toMatchObject([
      { anchorSeq: 1, role: "assistant", index: 1, count: 2 },
    ]);
  });

  it("carries the versions inside an exchange along with it", async () => {
    const { chat, repository, conversation, send, settled } = await setup();
    await send("Plan the offsite");
    const [question, answer] = await settled();
    await chat.retry(conversation.id, answer!.id);
    await settled();

    await chat.edit(conversation.id, question!.id, "Plan the offsite in Lisbon");
    await settled();
    const groups = await repository.visibleVersions(conversation.id);
    expect(groups).toMatchObject([{ anchorSeq: 0, role: "user", index: 1, count: 2 }]);

    await chat.switchVersion(conversation.id, groups[0]!.id, 0);
    expect((await repository.listMessages(conversation.id)).map(textOf)).toEqual(["Plan the offsite", "Answer 2"]);
    expect(await repository.visibleVersions(conversation.id)).toMatchObject([
      { anchorSeq: 0, role: "user", index: 0 },
      { anchorSeq: 1, role: "assistant", index: 1, count: 2 },
    ]);
  });

  it("refuses to edit a message from a version that is not shown", async () => {
    const { chat, conversation, send, settled } = await setup();
    await send("Plan the offsite");
    const [question] = await settled();
    await chat.edit(conversation.id, question!.id, "Plan the offsite in Lisbon");
    await settled();

    await expect(chat.edit(conversation.id, question!.id, "Again")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("replying to one of the agent's messages", () => {
  it("keeps the quoted words with the answer, tells the model, and ignores a quote it cannot find", async () => {
    const { chat, repository, conversation, settled } = await setup();
    const asked = await repository.insertMessage({
      conversationId: conversation.id,
      seq: await repository.nextSeq(conversation.id),
      role: "assistant",
      parts: [
        {
          type: "tool",
          id: "call_1",
          name: agentToolNames.message,
          title: null,
          input: { text: 'Book the room "Aurora"?' },
          output: "Sent.",
          status: "done",
        },
      ],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    const answer = (bubbleId: string) =>
      chat.send(conversation.id, {
        text: "Yes, for ten people",
        attachmentIds: [],
        quote: { messageId: asked.id, bubbleId },
        tools: { webSearch: false, research: false },
      });
    const { user } = await answer("call_1");
    expect(user.parts).toEqual([
      { type: "quote", messageId: asked.id, bubbleId: "call_1", text: 'Book the room "Aurora"?' },
      { type: "text", text: "Yes, for ten people" },
    ]);
    await settled();
    const files = new FileService({
      db: (await openDatabase({ memory: true })).db,
      dataDir: mkdtempSync(join(tmpdir(), "polen-quote-")),
    });
    const turns = await buildTurns([user], files);
    expect(turns[0]).toMatchObject({
      blocks: [
        {
          type: "text",
          text: 'The person is replying to this earlier message of yours: "Book the room \\"Aurora\\"?". Read what follows as the answer to it.',
        },
        { type: "text", text: "Yes, for ten people" },
      ],
    });
    const missing = await answer("call_9");
    expect(missing.user.parts).toEqual([{ type: "text", text: "Yes, for ten people" }]);
    await settled();
  });
});

describe("asking about a selection", () => {
  const selection = {
    artifactId: "art_deck",
    version: 4,
    targets: ["slide_b2"],
    label: "slide 3",
    title: "Q3 kickoff deck",
  };

  it("keeps the selection with the message, tells the model what it covers, and keeps it on edit", async () => {
    const { chat, repository, conversation, settled } = await setup();
    await chat.send(conversation.id, {
      text: "Make this shorter",
      attachmentIds: [],
      selection,
      tools: { webSearch: false, research: false },
    });
    const [question] = await settled();
    expect(question?.parts).toEqual([
      { type: "artifact_selection", ...selection },
      { type: "text", text: "Make this shorter" },
    ]);
    const files = new FileService({
      db: (await openDatabase({ memory: true })).db,
      dataDir: mkdtempSync(join(tmpdir(), "polen-sel-")),
    });
    const [turn] = await buildTurns(await repository.listMessages(conversation.id), files);
    expect(turn).toMatchObject({
      role: "user",
      blocks: [
        {
          type: "text",
          text: 'The person selected slide 3 in "Q3 kickoff deck" (art_deck, version 4). Targets: slide_b2. Change only these unless the request says otherwise.',
        },
        { type: "text", text: "Make this shorter" },
      ],
    });

    await chat.edit(conversation.id, question!.id, "Make this one line");
    const edited = (await settled()).find((message) => message.role === "user");
    expect(edited?.parts[0]).toEqual({ type: "artifact_selection", ...selection });
  });
});

describe("sending what is on screen in a live view", () => {
  it("keeps a real view's state with the message, ignores an unknown view and keeps it on edit", async () => {
    const { chat, repository, conversation, settled } = await setup();
    const shown = await repository.insertMessage({
      conversationId: conversation.id,
      seq: 0,
      role: "assistant",
      parts: [
        {
          type: "live_view",
          id: "lv_sales",
          status: "ready",
          title: "Northwind sales",
          html: "<h3>Sales</h3>",
          table: null,
          source: null,
        },
      ],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    const view = { messageId: shown.id, viewId: "lv_sales", label: "Quarter, North region", state: { period: "q" } };
    await chat.send(conversation.id, {
      text: "Why this one?",
      attachmentIds: [],
      view,
      tools: { webSearch: false, research: false },
    });
    const [question] = (await settled()).filter((message) => message.role === "user");
    expect(question?.parts).toEqual([
      { type: "live_view_state", ...view, title: "Northwind sales" },
      { type: "text", text: "Why this one?" },
    ]);

    await chat.edit(conversation.id, question!.id, "And the south?");
    const edited = (await settled()).find((message) => message.role === "user");
    expect(edited?.parts[0]).toEqual({ type: "live_view_state", ...view, title: "Northwind sales" });

    await chat.send(conversation.id, {
      text: "Still there?",
      attachmentIds: [],
      view: { ...view, viewId: "lv_other" },
      tools: { webSearch: false, research: false },
    });
    const last = (await settled()).filter((message) => message.role === "user").at(-1);
    expect(last?.parts).toEqual([{ type: "text", text: "Still there?" }]);
  });
});

describe("ChatService remembers the model", () => {
  it("keeps the model of each chat turn for the next new chat, and nothing from an incognito chat", async () => {
    const remembered: ModelSelection[] = [];
    const { chat, repository, send, settled } = await setup({
      rememberModel: async (selection) => {
        remembered.push(selection);
      },
    });
    await send("Draft the agenda for Monday");
    await settled();
    expect(remembered).toEqual([{ connectionId: "con_test", modelId: "test-small" }]);

    const hidden = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: { connectionId: "con_test", modelId: "test-small" },
      effort: null,
      incognito: true,
    });
    await chat.send(hidden.id, {
      text: "Just between us",
      attachmentIds: [],
      tools: { webSearch: false, research: false },
    });
    expect(remembered).toHaveLength(1);
  });
});

describe("observedTool", () => {
  const brand = {
    type: "skill" as const,
    skillId: "skl_brand_kit_01",
    name: "northwind-brand",
    source: "company" as const,
  };
  const deck: ToolHandler = {
    definition: { name: "create_deck", description: "Create a deck.", inputSchema: {} },
    run: async () => ({ output: "Created.", isError: false }),
  };
  const context = { conversationId: "chat_1", signal: new AbortController().signal };

  it("adds what the observers note about a call to the tool's parts", async () => {
    const seen: unknown[] = [];
    const observed = observedTool(deck, [
      (call) => {
        seen.push(call);
        return [brand];
      },
    ]);
    expect(await observed.run({ title: "Kickoff" }, context)).toEqual({
      output: "Created.",
      isError: false,
      parts: [brand],
    });
    expect(seen).toEqual([{ name: "create_deck", input: { title: "Kickoff" }, isError: false }]);
  });

  it("leaves the tool as it is without observers", () => {
    expect(observedTool(deck, [])).toBe(deck);
  });
});

describe("ChatService on Automatic", () => {
  const listed: Connection[] = [
    {
      id: "con_test",
      provider: "custom",
      kind: "api_key",
      label: "Test key",
      baseUrl: null,
      account: null,
      status: "ready",
      errorCode: null,
      limitResetsAt: null,
      usageWindow: null,
      position: 0,
      hasKey: true,
      createdAt: "2026-11-01T00:00:00.000Z",
    },
  ];
  const auto = { connectionId: "auto", modelId: "auto" };

  it("decides the model of each turn and keeps the decision on the answer", async () => {
    const { repository, conversation, send, settled } = await setup({ listed });
    await repository.updateConversation(conversation.id, { model: auto });
    await send("What is on Monday?");
    const [, answer] = await settled();
    expect(answer?.model).toEqual({ connectionId: "con_test", modelId: "test-small" });
    expect(answer?.auto).toMatchObject({ kind: "quick", classifiedBy: "rules", source: "default" });
    expect((await repository.getConversation(conversation.id))?.model).toEqual(auto);
  });

  it("redoes one answer with another model and keeps the chat on Automatic", async () => {
    const { chat, repository, conversation, send, settled } = await setup({ listed });
    await repository.updateConversation(conversation.id, { model: auto });
    await send("What is on Monday?");
    const [, first] = await settled();
    await chat.retry(conversation.id, first!.id, { connectionId: "con_test", modelId: "test-small" });
    const [, redone] = await settled();
    expect(redone?.id).not.toBe(first?.id);
    expect(redone?.auto).toBeNull();
    expect((await repository.getConversation(conversation.id))?.model).toEqual(auto);
  });

  it("lets Auto think by the kind of question, and follows a level the person picks", async () => {
    const efforts: Effort[] = ["low", "medium", "high", "xhigh", "max"];
    const { repository, conversation, send, settled, requests } = await setup({ listed, efforts });
    await repository.updateConversation(conversation.id, { model: auto });
    await send("What is on Monday?");
    await settled();
    expect(requests.at(-1)).toMatchObject({ effort: "low", supportsEffort: true });
    await send("Why did churn rise in March?", { effort: "xhigh" });
    await settled();
    expect(requests.at(-1)).toMatchObject({ effort: "xhigh", supportsEffort: true });
    await send("And in April?");
    await settled();
    expect(requests.at(-1)?.effort).toBe("xhigh");
    await send("What is on Tuesday?", { effort: null });
    await settled();
    expect(requests.at(-1)?.effort).toBe("low");
  });

  it("decides by the question on a picked model too, until a level is picked", async () => {
    const { send, settled, requests } = await setup({ efforts: ["low", "medium", "high"] });
    await send("What is on Monday?");
    await settled();
    expect(requests.at(-1)?.effort).toBe("low");
    await send("Plan it again", { effort: "xhigh" });
    await settled();
    expect(requests.at(-1)?.effort).toBe("high");
  });

  it("refuses an Automatic turn when nothing is connected", async () => {
    const { repository, conversation, send } = await setup();
    await repository.updateConversation(conversation.id, { model: auto });
    await expect(send("Hello")).rejects.toMatchObject({ code: "no_connection" });
  });
});

describe("held turns", () => {
  it("waits for the person to stop sending, then answers every message in one turn", async () => {
    const { chat, repository, conversation, send, settled, requests } = await setup();
    chat.addTurnHolder(async () => 40);

    const first = await send("Looks good");
    const second = await send("just drop the last line");

    expect(first.assistants).toEqual([]);
    expect(second.assistants).toEqual([]);
    expect(chat.isHolding(conversation.id)).toBe(true);
    expect((await repository.listMessages(conversation.id)).map((message) => message.role)).toEqual(["user", "user"]);

    for (let attempt = 0; attempt < 100 && requests.length === 0; attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    const messages = await settled();
    expect(messages.map((message) => message.role)).toEqual(["user", "user", "assistant"]);
    expect(requests).toHaveLength(1);
    const userTurns = requests[0]?.turns.filter((turn) => turn.role === "user") ?? [];
    expect(userTurns).toHaveLength(1);
    expect(chat.isHolding(conversation.id)).toBe(false);
  });

  it("keeps holding while the person types and answers at once without a holder", async () => {
    const { chat, conversation, send, settled } = await setup();
    let holds = true;
    chat.addTurnHolder(async () => (holds ? 30 : null));

    expect(chat.keepHolding(conversation.id, 30)).toBe(false);
    await send("one");
    expect(chat.keepHolding(conversation.id, 60)).toBe(true);
    holds = false;
    const sent = await send("[agent:check]");

    expect(sent.assistants).toHaveLength(1);
    expect(chat.isHolding(conversation.id)).toBe(false);
    expect((await settled()).filter((message) => message.role === "assistant")).toHaveLength(1);
  });
});

describe("observedTool revisers", () => {
  const send: ToolHandler = {
    definition: { name: "mail__send", description: "Send.", inputSchema: {} },
    run: async () => ({ output: "The person did not allow this call.", isError: true }),
  };
  const context = { conversationId: "chat_1", signal: new AbortController().signal };

  it("replaces the output the model reads when a reviser answers", async () => {
    const seen: unknown[] = [];
    const revised = observedTool(
      send,
      [],
      [
        (call) => {
          seen.push(call);
          return "Later.";
        },
      ],
    );
    expect(await revised.run({}, context)).toEqual({ output: "Later.", isError: true });
    expect(seen).toEqual([
      { conversationId: "chat_1", name: "mail__send", output: "The person did not allow this call.", isError: true },
    ]);
  });

  it("keeps the output when no reviser answers", async () => {
    const kept = observedTool(send, [], [() => null]);
    expect((await kept.run({}, context)).output).toBe("The person did not allow this call.");
  });
});

describe("held turns that meet a running turn", () => {
  it("waits for the running turn and then answers, instead of dropping the message or starting a second turn", async () => {
    const { chat, conversation, send, settled, requests } = await setup();
    chat.addTurnHolder(async () => 20);
    const busy = { running: false };
    const runner = (chat as unknown as { runner: { isRunning: (id: string) => boolean } }).runner;
    const isRunning = runner.isRunning.bind(runner);
    runner.isRunning = (id) => (id === conversation.id && busy.running) || isRunning(id);

    await send("one");
    busy.running = true;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(requests).toHaveLength(0);
    expect(chat.isHolding(conversation.id)).toBe(true);
    busy.running = false;
    for (let attempt = 0; attempt < 300 && requests.length === 0; attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    await settled();
    expect(requests).toHaveLength(1);
  });
});

describe("messages queued while the agent works", () => {
  async function busySetup() {
    const context = await setup();
    const busy = { running: true };
    const runner = (context.chat as unknown as { runner: { isRunning: (id: string) => boolean } }).runner;
    const isRunning = runner.isRunning.bind(runner);
    runner.isRunning = (id) => (id === context.conversation.id && busy.running) || isRunning(id);
    return { ...context, busy };
  }

  it("refuses a message while a turn runs when no area keeps a queue for the conversation", async () => {
    const { send } = await busySetup();
    await expect(send("one more thing")).rejects.toMatchObject({ code: "busy" });
  });

  it("keeps the message and answers it after the running turn ends", async () => {
    const { chat, conversation, send, settled, requests, busy } = await busySetup();
    chat.addQueueKeeper(async (id) => id === conversation.id);

    const sent = await send("also check the Northwind contract");
    expect(sent.assistants).toEqual([]);
    expect(chat.isHolding(conversation.id)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(requests).toHaveLength(0);

    busy.running = false;
    for (let attempt = 0; attempt < 300 && requests.length === 0; attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect((await settled()).map((message) => message.role)).toEqual(["user", "assistant"]);
  });

  it("removes a queued message, and stops waiting when nothing else is queued", async () => {
    const { chat, repository, conversation, send, busy, requests } = await busySetup();
    chat.addQueueKeeper(async () => true);
    const { user } = await send("never mind this one");

    await chat.unqueue(conversation.id, user.id);

    expect(await repository.listMessages(conversation.id)).toEqual([]);
    expect(chat.isHolding(conversation.id)).toBe(false);
    busy.running = false;
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(requests).toHaveLength(0);
  });

  it("keeps waiting for the rest of the queue after one message is removed", async () => {
    const { chat, conversation, send } = await busySetup();
    chat.addQueueKeeper(async () => true);
    const first = await send("first");
    await send("second");

    await chat.unqueue(conversation.id, first.user.id);

    expect(chat.isHolding(conversation.id)).toBe(true);
  });

  it("keeps waiting when removing the message fails", async () => {
    const { chat, repository, conversation, send } = await busySetup();
    chat.addQueueKeeper(async () => true);
    const { user } = await send("keep me");
    repository.deleteMessage = async () => {
      throw new Error("disk full");
    };

    await expect(chat.unqueue(conversation.id, user.id)).rejects.toThrow("disk full");
    expect(chat.isHolding(conversation.id)).toBe(true);
  });

  it("refuses to remove a message that is not waiting in the queue", async () => {
    const { chat, conversation, send, settled } = await setup();
    const { user } = await send("hello");
    await settled();
    await expect(chat.unqueue(conversation.id, user.id)).rejects.toMatchObject({ code: "not_queued" });
  });
});
