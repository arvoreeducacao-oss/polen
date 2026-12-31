import { describe, expect, it, vi } from "vitest";
import {
  AgentVoiceError,
  agentToolNames,
  agentVoiceFunctionNames,
  geminiLiveTokens,
  type Approval,
  type LiveSetup,
} from "@polen/shared";
import type { StoredMessage } from "../../../chat/repository.ts";
import { agentVoiceRoutes } from "./routes.ts";
import { AgentVoice, forgetOldest, maxToldItems, sentTexts, type AgentVoiceSource } from "./service.ts";

type FakeMessage = Pick<StoredMessage, "id" | "conversationId" | "role" | "parts">;

function said(id: string, conversationId: string, ...texts: string[]): FakeMessage {
  return {
    id,
    conversationId,
    role: "assistant",
    parts: texts.map((text, index) => ({
      type: "tool" as const,
      id: `${id}_${index}`,
      name: agentToolNames.message,
      title: null,
      input: { text },
      output: "Sent.",
      status: "done" as const,
    })),
  };
}

function card(id: string, conversationId: string, kind: Approval["kind"] = "tool"): Approval {
  return {
    id,
    conversationId,
    messageId: null,
    kind,
    title: "Send an email to Ana Souza",
    detail: "Subject: Northwind kickoff",
    source: "Mail",
    status: "pending",
    decision: null,
    sessionAllowed: false,
    createdAt: "2026-12-17T10:00:00Z",
  } as Approval;
}

function harness(
  options: {
    key?: string | null;
    status?: "on" | "off";
    answerWaitMs?: number;
    settings?: Map<string, unknown>;
    source?: () => Promise<AgentVoiceSource>;
    sendFails?: boolean;
    parked?: boolean;
  } = {},
) {
  const home = "con_home";
  const messages: FakeMessage[] = [];
  const pending: Approval[] = [];
  const settings = options.settings ?? new Map<string, unknown>();
  const minted: LiveSetup[] = [];
  const reactions: string[] = [];
  const running = new Set<string>();
  const sent: string[] = [];
  let onSend: (text: string) => void = () => undefined;
  const voice = new AgentVoice({
    connections: {
      list: async () =>
        options.key === null ? [] : ([{ id: "conn_google", provider: "google", status: "ok" }] as never),
    },
    keys: { get: () => (options.key === null ? null : (options.key ?? "test-key")) },
    settings: {
      read: async (key, schema) => schema.parse(settings.get(key) ?? {}),
      write: async (key, value) => void settings.set(key, value),
    },
    repository: {
      getMessage: async (id) => (messages.find((message) => message.id === id) as StoredMessage) ?? null,
      listMessages: async (conversationId) =>
        messages.filter((message) => message.conversationId === conversationId) as StoredMessage[],
    },
    approvals: { listPending: async () => pending, isParked: (id) => options.parked === true && id.length > 0 },
    agent: {
      config: async () => ({ status: options.status ?? "on" }) as never,
      owns: async (conversationId) => conversationId.startsWith("con_"),
      home: async () => ((options.status ?? "on") === "off" ? null : home),
      reactToCard: async (id, reaction, always) => {
        reactions.push(always ? `${id}:${reaction}:always` : `${id}:${reaction}`);
        const index = pending.findIndex((approval) => approval.id === id);
        const [decided] = pending.splice(index, 1);
        return decided as Approval;
      },
    },
    isRunning: (conversationId) => running.has(conversationId),
    send: async (_conversationId, text) => {
      if (options.sendFails) throw new Error("busy");
      sent.push(text);
      onSend(text);
    },
    name: async () => "Ana",
    mint: async ({ setup }) => {
      minted.push(setup);
      return "auth_tokens/test";
    },
    answerWaitMs: options.answerWaitMs ?? 1000,
    idleWaitMs: 50,
    cardSettleMs: 0,
    ...(options.source ? { source: options.source } : {}),
  });
  return {
    home,
    voice,
    messages,
    pending,
    minted,
    reactions,
    running,
    sent,
    settings,
    whenSent: (handler: (text: string) => void) => {
      onSend = handler;
    },
  };
}

describe("forgetOldest", () => {
  it("keeps only the newest items", () => {
    const told = new Set<string>();
    for (let index = 0; index < maxToldItems + 3; index += 1) {
      told.add(`apr_${index}`);
      forgetOldest(told);
    }
    expect(told.size).toBe(maxToldItems);
    expect(told.has("apr_0")).toBe(false);
    expect(told.has(`apr_${maxToldItems + 2}`)).toBe(true);
  });
});

describe("sentTexts", () => {
  it("keeps only the agent's chat messages", () => {
    expect(sentTexts(said("msg_1", "con_home", "Hi", "Two things today"))).toEqual(["Hi", "Two things today"]);
    expect(sentTexts({ role: "user", parts: [{ type: "text", text: "hello" }] })).toEqual([]);
  });

  it("says a correction even when the wrong message was already heard", () => {
    const wrong = said("msg_1", "con_home", "Ana waits", "The review is on Thursday");
    const right = said("msg_2", "con_home", "The review is on Friday").parts.map((part) =>
      part.type === "tool" ? { ...part, input: { text: "The review is on Friday", replaces_last: true } } : part,
    );
    const message = { ...wrong, parts: [...wrong.parts, ...right] };
    expect(sentTexts(message)).toEqual(["Ana waits", "The review is on Friday"]);
    expect(sentTexts(message, 2)).toEqual(["The review is on Friday"]);
    expect(sentTexts(message, 3)).toEqual([]);
  });
});

describe("AgentVoice source", () => {
  const closed = async (): Promise<AgentVoiceSource> => ({ kind: "closed" });

  it("is open with the person's own key when nothing limits it", async () => {
    const { voice } = harness();
    expect(await voice.status()).toMatchObject({ allowed: true, available: true });
  });

  it("stays closed when the company has not turned it on for the person", async () => {
    const { voice, minted } = harness({ source: closed });
    expect(await voice.status()).toMatchObject({ allowed: false, available: false });
    await expect(voice.start({ locale: "en" })).rejects.toMatchObject({ code: "not_allowed" });
    expect(minted).toEqual([]);
  });

  it("stays closed when the company cannot be asked", async () => {
    const { voice } = harness({
      source: async () => {
        throw new Error("offline");
      },
    });
    expect(await voice.status()).toMatchObject({ allowed: false, available: false });
  });

  it("uses the company token without a key of the person's own", async () => {
    const asked: string[] = [];
    const { voice, minted } = harness({
      key: null,
      source: async () => ({
        kind: "company",
        mint: async (instructions) => {
          asked.push(instructions);
          return "auth_tokens/company";
        },
      }),
    });
    expect(await voice.status()).toMatchObject({ allowed: true, available: true });
    const session = await voice.start({ locale: "en" });
    expect(session.token).toBe("auth_tokens/company");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("Ana");
    expect(minted).toEqual([]);
  });

  it("passes on a company refusal", async () => {
    const { voice } = harness({
      key: null,
      source: async () => ({
        kind: "company",
        mint: async () => {
          throw new AgentVoiceError("not_allowed");
        },
      }),
    });
    await expect(voice.start({ locale: "en" })).rejects.toMatchObject({ code: "not_allowed" });
  });
});

describe("agentVoiceRoutes", () => {
  it("answers only the status while the voice is closed", async () => {
    const { voice } = harness({ source: async () => ({ kind: "closed" }) });
    const app = agentVoiceRoutes(voice);
    const status = await app.request("/");
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ voice: { allowed: false } });
    for (const [method, path] of [
      ["POST", "/sessions"],
      ["POST", "/ask"],
      ["PATCH", "/"],
      ["GET", "/events"],
    ] as const) {
      const response = await app.request(path, {
        method,
        headers: { "content-type": "application/json" },
        ...(method === "GET" ? {} : { body: "{}" }),
      });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "not_allowed" });
    }
  });
});

describe("AgentVoice.start", () => {
  it("needs a Google key", async () => {
    const { voice } = harness({ key: null });
    await expect(voice.start({ locale: "en" })).rejects.toMatchObject({ code: "no_connection" });
  });

  it("needs the agent on", async () => {
    const { voice } = harness({ status: "off" });
    await expect(voice.start({ locale: "en" })).rejects.toMatchObject({ code: "agent_off" });
  });

  it("locks the opening, the waiting cards and the functions into the token", async () => {
    const { voice, messages, pending, minted } = harness();
    messages.push(said("msg_news", "con_home", "Ana answered about the Northwind deal."));
    pending.push(card("apr_1", "con_home"));
    const session = await voice.start({ locale: "pt-BR", messageId: "msg_news" });
    expect(session.token).toBe("auth_tokens/test");
    const setup = minted[0];
    expect(setup?.instructions).toContain("Ana answered about the Northwind deal.");
    expect(setup?.instructions).toContain("id apr_1: Send an email to Ana Souza");
    expect(setup?.instructions).toContain("Brazilian Portuguese");
    expect(setup?.functions.map((fn) => fn.name)).toEqual(Object.values(agentVoiceFunctionNames));
  });

  it("ignores a message the agent does not own", async () => {
    const { voice, messages, minted } = harness();
    messages.push(said("msg_other", "other_chat", "Private note"));
    await voice.start({ locale: "en", messageId: "msg_other" });
    expect(minted[0]?.instructions).not.toContain("Private note");
  });
});

describe("AgentVoice.ask", () => {
  it("sends the words to the home conversation and returns only what the agent said after them", async () => {
    const { voice, messages, home, sent, whenSent } = harness();
    messages.push(said("msg_old", home, "Old message"));
    whenSent(() => {
      setTimeout(() => {
        messages.push(said("msg_new", home, "You have two meetings.", "The first is at 10."));
        voice.turnEnded({ conversationId: home });
      }, 5);
    });
    const outcome = await voice.ask("What do I have today?");
    expect(sent).toEqual(["What do I have today?"]);
    expect(outcome).toEqual({ messages: ["You have two meetings.", "The first is at 10."], cards: [], working: false });
  });

  it("returns as soon as the agent asks for an approval", async () => {
    const { voice, pending, home, whenSent } = harness();
    whenSent(() => {
      setTimeout(() => {
        const created = card("apr_2", home);
        pending.push(created);
        voice.approvalChanged(created);
      }, 5);
    });
    const outcome = await voice.ask("Email Ana");
    expect(outcome.cards.map((item) => item.id)).toEqual(["apr_2"]);
    expect(outcome.working).toBe(false);
  });

  it("says the agent is still working when it takes too long", async () => {
    const { voice } = harness({ answerWaitMs: 20 });
    expect(await voice.ask("Plan my week")).toEqual({ messages: [], cards: [], working: true });
  });

  it("returns the waiting card instead of sending while a turn waits on it", async () => {
    const { voice, pending, home, running, sent } = harness();
    running.add(home);
    pending.push(card("apr_3", home));
    const outcome = await voice.ask("Anything else?");
    expect(sent).toEqual([]);
    expect(outcome.cards.map((item) => item.id)).toEqual(["apr_3"]);
  });

  it("refuses when the agent is off", async () => {
    const { voice } = harness({ status: "off" });
    await expect(voice.ask("Hello")).rejects.toBeInstanceOf(AgentVoiceError);
  });

  it("says the agent is busy instead of working when the words could not be sent", async () => {
    const { voice } = harness({ sendFails: true });
    await expect(voice.ask("Plan my week")).rejects.toMatchObject({ code: "busy" });
  });
});

describe("AgentVoice.decide", () => {
  it("answers the card and returns what the agent said next", async () => {
    const { voice, pending, messages, home, reactions } = harness();
    pending.push(card("apr_4", home));
    const answering = voice.decide("apr_4", "ok");
    setTimeout(() => {
      messages.push(said("msg_done", home, "Sent the email to Ana."));
      voice.turnEnded({ conversationId: home });
    }, 5);
    expect(await answering).toEqual({ messages: ["Sent the email to Ana."], cards: [], working: false });
    expect(reactions).toEqual(["apr_4:ok"]);
  });

  it("leaves a card that only its own screen can answer to the person", async () => {
    const { voice, pending, home, reactions, running } = harness();
    running.add(home);
    pending.push(card("apr_screen", home, "connector"));
    const outcome = await voice.ask("Anything waiting?");
    expect(outcome.cards).toEqual([expect.objectContaining({ id: "apr_screen", needsScreen: true })]);
    await expect(voice.decide("apr_screen", "ok")).rejects.toMatchObject({ code: "needs_screen" });
    expect(reactions).toEqual([]);
  });

  it("offers a card for good when the service does, and passes the person's always on", async () => {
    const { voice, pending, home, reactions, running } = harness();
    running.add(home);
    pending.push({
      ...card("apr_mail", home),
      title: "Mail · Search email threads",
      choices: [
        { value: "ALLOW_ONCE", label: "Allow once" },
        { value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool" },
      ],
    } as Approval);
    const outcome = await voice.ask("Anything waiting?");
    expect(outcome.cards).toEqual([expect.objectContaining({ id: "apr_mail", offersAlways: true })]);
    running.delete(home);
    const answering = voice.decide("apr_mail", "ok", true);
    setTimeout(() => voice.turnEnded({ conversationId: home }), 5);
    await answering;
    expect(reactions).toEqual(["apr_mail:ok:always"]);
  });

  it("comes back at once from a no to a card the agent is not waiting for", async () => {
    const { voice, pending, home, reactions } = harness({ parked: true, answerWaitMs: 60_000 });
    pending.push(card("apr_parked", home));
    expect(await voice.decide("apr_parked", "later")).toEqual({ messages: [], cards: [], working: false });
    expect(reactions).toEqual(["apr_parked:later"]);
  });

  it("refuses a card that is not the agent's", async () => {
    const { voice, pending } = harness();
    pending.push(card("apr_5", "other_chat"));
    await expect(voice.decide("apr_5", "ok")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("AgentVoice news", () => {
  it("tells listeners what the agent said and reports whether anyone heard", async () => {
    const { voice, messages, home } = harness();
    messages.push(said("msg_brief", home, "Good morning, three things today."));
    const event = { kind: "brief" as const, messageId: "msg_brief", titles: [], path: "/agents" };
    expect(await voice.announce(event)).toBe(false);
    const heard: string[][] = [];
    const stop = voice.subscribe((news) => heard.push(news.messages));
    expect(await voice.announce(event)).toBe(true);
    expect(heard).toEqual([["Good morning, three things today."]]);
    stop();
    expect(await voice.announce(event)).toBe(false);
  });

  it("speaks up when a run stops on a card nobody asked for by voice", async () => {
    const { voice, pending, messages, home } = harness();
    const heard: { messages: string[]; cards: string[] }[] = [];
    voice.subscribe((news) => heard.push({ messages: news.messages, cards: news.cards.map((item) => item.id) }));
    messages.push(said("msg_run", home, "Ana Souza asked for the Northwind proposal."));
    const created = { ...card("apr_6", home), messageId: "msg_run" };
    pending.push(created);
    voice.approvalChanged(created);
    await vi.waitFor(() => expect(heard).toHaveLength(1));
    expect(heard).toEqual([{ messages: ["Ana Souza asked for the Northwind proposal."], cards: ["apr_6"] }]);
    const ended = { kind: "needs_you" as const, messageId: "msg_run", titles: [], path: "/agents" };
    expect(await voice.announce(ended)).toBe(true);
    expect(heard).toHaveLength(1);
  });

  it("finds what the agent said when the card does not name its message", async () => {
    const { voice, pending, messages, home } = harness();
    const heard: { messageId: string; messages: string[] }[] = [];
    voice.subscribe((news) => heard.push({ messageId: news.messageId, messages: news.messages }));
    messages.push(said("msg_run", home, "Ana Souza asked for the Northwind proposal.", "Can I send the reply?"));
    const created = card("apr_9", home);
    pending.push(created);
    voice.approvalChanged(created);
    await vi.waitFor(() => expect(heard).toHaveLength(1));
    expect(heard).toEqual([
      { messageId: "msg_run", messages: ["Ana Souza asked for the Northwind proposal.", "Can I send the reply?"] },
    ]);
  });

  it("stays quiet about a card a voice request is already waiting for", async () => {
    const { voice, pending, home, whenSent } = harness();
    const heard: string[] = [];
    voice.subscribe((news) => heard.push(news.kind));
    whenSent(() => {
      setTimeout(() => {
        const created = card("apr_8", home);
        pending.push(created);
        voice.approvalChanged(created);
      }, 5);
    });
    await voice.ask("Email Ana");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(heard).toEqual([]);
  });

  it("does not repeat at the end of the turn what a voice request already returned", async () => {
    const { voice, messages, home, whenSent } = harness();
    const heard: string[][] = [];
    voice.subscribe((news) => heard.push(news.messages));
    whenSent(() => {
      setTimeout(() => {
        messages.push(said("msg_reply", home, "You have two meetings."));
        voice.turnEnded({ conversationId: home });
      }, 5);
    });
    await voice.ask("What do I have today?");
    const ended = { kind: "answered" as const, messageId: "msg_reply", titles: [], path: "/agents" };
    expect(await voice.announce(ended)).toBe(true);
    expect(heard).toEqual([]);
  });

  it("remembers that voice was on after a restart", async () => {
    const first = harness();
    await first.voice.setEnabled(true);
    const event = { kind: "news" as const, messageId: "msg_1", titles: [], path: "/agents" };
    const { voice } = harness({ settings: first.settings });
    expect(voice.pushEvent(event).path).toBe("/agents");
    await voice.load();
    expect(voice.pushEvent(event).path).toBe("/agents/voice?say=msg_1");
  });

  it("points the push at the voice screen only when voice is on", async () => {
    const { voice } = harness();
    const event = { kind: "news" as const, messageId: "msg_1", titles: [], path: "/agents" };
    expect(voice.pushEvent(event).path).toBe("/agents");
    await voice.setEnabled(true);
    expect(voice.pushEvent(event).path).toBe("/agents/voice?say=msg_1");
  });
});

describe("geminiLiveTokens", () => {
  const setup: LiveSetup = { model: "gemini-4-live", instructions: "Be brief.", functions: [] };

  it("asks for a single-use token with the setup locked", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const mint = geminiLiveTokens({
      now: () => Date.parse("2026-12-17T10:00:00Z"),
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response(JSON.stringify({ name: "auth_tokens/abc" }), { status: 200 });
      },
    });
    expect(await mint({ apiKey: "test-key", setup })).toBe("auth_tokens/abc");
    const body = JSON.parse(String(calls[0]?.init.body));
    expect(calls[0]?.url).toContain("/v1alpha/auth_tokens");
    expect((calls[0]?.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key");
    expect(body.uses).toBe(1);
    expect(body.newSessionExpireTime).toBe("2026-12-17T10:01:00.000Z");
    expect(body.bidiGenerateContentSetup.model).toBe("models/gemini-4-live");
    expect(body.bidiGenerateContentSetup.systemInstruction.parts[0].text).toBe("Be brief.");
  });

  it("reports a rejected key", async () => {
    const mint = geminiLiveTokens({ fetch: async () => new Response("{}", { status: 403 }) });
    await expect(mint({ apiKey: "test-key", setup })).rejects.toMatchObject({ code: "auth" });
  });

  it("reports an invalid key that Google answers with a bad request", async () => {
    const body = JSON.stringify({ error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } });
    const mint = geminiLiveTokens({ fetch: async () => new Response(body, { status: 400 }) });
    await expect(mint({ apiKey: "test-key", setup })).rejects.toMatchObject({ code: "auth" });
  });

  it("reports another bad request as unavailable", async () => {
    const mint = geminiLiveTokens({ fetch: async () => new Response("{}", { status: 400 }) });
    await expect(mint({ apiKey: "test-key", setup })).rejects.toMatchObject({ code: "unavailable" });
  });
});
