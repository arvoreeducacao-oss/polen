import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import {
  AgentCallShown,
  AgentVoiceError,
  agentCallEnginePath,
  agentCallStartMs,
  liveOpening,
  readBackRequest,
  type AgentVoiceCard,
  type AgentVoiceNews,
  type AgentVoiceOutcome,
} from "@polen/shared";
import type { AgentCallOptions, AgentCallTimes } from "./agent-call.ts";
import { AgentCalls } from "./agent-calls.ts";

const callId = "a".repeat(22);
const cleanups: (() => void)[] = [];
const email: AgentVoiceCard = {
  id: "apr_1",
  title: "Send an email to Ana Souza",
  detail: "Subject: Northwind kickoff",
};
const nothing: AgentVoiceOutcome = { messages: [], cards: [], working: false };
const quick: Partial<AgentCallTimes> = { showMs: 1, tickMs: 5, returnMs: 60, goodbyeMs: 10 };

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

type Told = { type: string; shown?: unknown };
type Heard = {
  setup?: unknown;
  clientContent?: { turns: { parts: { text: string }[] }[] };
  realtimeInput?: { audio?: { data: string }; audioStreamEnd?: boolean };
  toolResponse?: { functionResponses: { id: string; response: Record<string, unknown> }[] };
};

async function portOf(server: { address: () => unknown; once: (event: "listening", done: () => void) => unknown }) {
  if (!server.address()) await new Promise<void>((resolve) => server.once("listening", resolve));
  return (server.address() as AddressInfo).port;
}

async function setup(options: { times?: Partial<AgentCallTimes>; start?: () => Promise<never> } = {}) {
  const model = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  cleanups.push(() => model.close());
  const heard: Heard[] = [];
  let live: WebSocket | null = null;
  model.on("connection", (socket) => {
    live = socket;
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as Heard;
      heard.push(message);
      if (message.setup) socket.send(JSON.stringify({ setupComplete: {} }));
    });
  });
  const listeners = new Set<(news: AgentVoiceNews) => void>();
  let cards: AgentVoiceCard[] = [];
  const voice = {
    start: vi.fn(options.start ?? (async () => ({ token: "one-use", model: "voice-model" }))),
    ask: vi.fn(async () => nothing),
    decide: vi.fn(async () => nothing),
    waiting: async () => cards,
    subscribe: (listener: (news: AgentVoiceNews) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const calls = new AgentCalls({
    voice: voice as AgentCallOptions["voice"],
    liveUrl: `ws://127.0.0.1:${await portOf(model)}`,
    times: { ...quick, ...options.times },
  });
  const engine = createServer();
  engine.on("upgrade", (request, socket, head) => {
    if (!calls.handleUpgrade(request, socket, head)) socket.destroy();
  });
  engine.listen(0, "127.0.0.1");
  cleanups.push(() => {
    calls.close();
    engine.close();
  });
  const port = await portOf(engine);

  const expectCall = (id = callId) =>
    new Promise<boolean>((resolve) => calls.expect(id, 5000, (answered) => resolve(answered)));

  const pickUp = (id = callId, at = Date.now()) => {
    const query = new URLSearchParams({ call: id, at: String(at), locale: "en", messageId: "msg_1" });
    const socket = new WebSocket(`ws://127.0.0.1:${port}${agentCallEnginePath}?${query.toString()}`);
    const told: Told[] = [];
    const sounds: Buffer[] = [];
    const phone = { socket, told, sounds, closed: null as number | null, refused: null as number | null };
    socket.on("message", (data, isBinary) => {
      if (isBinary) sounds.push(data as Buffer);
      else told.push(JSON.parse(String(data)) as Told);
    });
    socket.on("close", (code) => {
      phone.closed = code;
    });
    socket.on("unexpected-response", (request, response) => {
      phone.refused = response.statusCode ?? null;
      request.destroy();
    });
    socket.on("error", () => undefined);
    return {
      ...phone,
      closedWith: () => phone.closed,
      refusedWith: () => phone.refused,
      types: () => told.map(({ type }) => type),
      shown: () => {
        const last = told.filter(({ type }) => type === "show").at(-1)?.shown;
        return last ? AgentCallShown.parse(last) : null;
      },
      send: (message: unknown) => socket.send(JSON.stringify(message)),
    };
  };

  return {
    calls,
    heard,
    listeners,
    voice,
    pickUp,
    expectCall,
    say: (message: Record<string, unknown>) => live?.send(JSON.stringify(message)),
    dropModel: () => live?.terminate(),
    setCards: (next: AgentVoiceCard[]) => {
      cards = next;
    },
    toldModel: () => heard.flatMap((message) => message.clientContent?.turns.map((turn) => turn.parts[0]?.text) ?? []),
    answers: () => heard.flatMap((message) => message.toolResponse?.functionResponses ?? []),
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function talking(given: Setup) {
  const phone = given.pickUp();
  await vi.waitFor(() => expect(phone.types()).toContain("answered"));
  await vi.waitFor(() => expect(given.toldModel()).toContain(liveOpening));
  return phone;
}

const calling = (id: string, name: string, args: Record<string, unknown>) => ({
  toolCall: { functionCalls: [{ id, name, args }] },
});
const soundOf = (sound: Buffer) => ({
  serverContent: {
    modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: sound.toString("base64") } }] },
  },
});

describe("a call with the agent", () => {
  it("rings until the model is there, then carries the sound both ways", async () => {
    const given = await setup();
    const phone = await talking(given);
    expect(given.voice.start).toHaveBeenCalledExactlyOnceWith({ locale: "en", messageId: "msg_1" });
    expect(phone.told[0]).toMatchObject({ type: "show", shown: { phase: "calling" } });
    phone.socket.send(Buffer.from([1, 0, 2, 0]));
    await vi.waitFor(() =>
      expect(given.heard.find((message) => message.realtimeInput?.audio)?.realtimeInput?.audio?.data).toBe("AQACAA=="),
    );
    given.say(soundOf(Buffer.alloc(4800, 7)));
    await vi.waitFor(() => expect(phone.sounds).toEqual([Buffer.alloc(4800, 7)]));
    await vi.waitFor(() => expect(phone.shown()?.phase).toBe("listening"));
    expect(phone.told).toContainEqual(
      expect.objectContaining({ shown: expect.objectContaining({ phase: "speaking" }) }),
    );
  });

  it("shows what each side says, and starts again at each turn", async () => {
    const given = await setup();
    const phone = await talking(given);
    given.say({ serverContent: { outputTranscription: { text: "Good " } } });
    given.say({ serverContent: { outputTranscription: { text: "morning" }, turnComplete: true } });
    given.say({ serverContent: { inputTranscription: { text: "What " } } });
    given.say({ serverContent: { inputTranscription: { text: "is new?" } } });
    await vi.waitFor(() => expect(phone.shown()).toMatchObject({ words: "Good morning", said: "What is new?" }));
    given.say({ serverContent: { outputTranscription: { text: "One thing" } } });
    await vi.waitFor(() => expect(phone.shown()?.words).toBe("One thing"));
  });

  it("asks the agent, and stops the sound when the person talks over it", async () => {
    const given = await setup();
    given.voice.ask.mockResolvedValue({ ...nothing, messages: ["Two meetings."] });
    const phone = await talking(given);
    given.say(calling("call_1", "ask_agent", { request: "What is my day like?" }));
    await vi.waitFor(() =>
      expect(given.answers()).toEqual([
        expect.objectContaining({ id: "call_1", response: expect.objectContaining({ agent_said: ["Two meetings."] }) }),
      ]),
    );
    expect(given.voice.ask).toHaveBeenCalledExactlyOnceWith("What is my day like?");
    given.say({ serverContent: { interrupted: true } });
    await vi.waitFor(() => expect(phone.types()).toContain("quiet"));
  });

  it("sends nothing by voice before the card was read back and the person spoke again", async () => {
    const given = await setup();
    await talking(given);
    given.say({ serverContent: { inputTranscription: { text: "Go ahead" } } });
    given.say(calling("call_1", "answer_approval", { id: email.id, reaction: "ok" }));
    await vi.waitFor(() => expect(given.answers()[0]?.response).toEqual({ error: readBackRequest }));
    expect(given.voice.decide).not.toHaveBeenCalled();
    given.say({ serverContent: { turnComplete: true } });
    given.say({ serverContent: { inputTranscription: { text: "Yes" } } });
    given.say(calling("call_2", "answer_approval", { id: email.id, reaction: "ok" }));
    await vi.waitFor(() => expect(given.voice.decide).toHaveBeenCalledExactlyOnceWith(email.id, "ok", false));
  });

  it("takes an answer by touch at once, and only for a card it is showing", async () => {
    const given = await setup();
    const own: AgentVoiceCard = { id: "apr_2", title: "Connect Northwind Mail", detail: "", needsScreen: true };
    given.setCards([email, own]);
    const phone = await talking(given);
    await vi.waitFor(() => expect(phone.shown()?.cards).toEqual([email, own]));
    const decide = (id: string) => phone.send({ type: "page", message: { do: "decide", id, reaction: "ok" } });
    decide("apr_9");
    decide(own.id);
    given.setCards([own]);
    decide(email.id);
    await vi.waitFor(() => expect(phone.shown()?.cards).toEqual([own]));
    await vi.waitFor(() =>
      expect(given.toldModel().at(-1)).toContain('answered the card "Send an email to Ana Souza"'),
    );
    expect(given.voice.decide).toHaveBeenCalledExactlyOnceWith(email.id, "ok", false);
  });

  it("passes what the person typed, and the news of the agent", async () => {
    const given = await setup();
    const phone = await talking(given);
    phone.send({ type: "page", message: { do: "say", text: "Open the Northwind file" } });
    await vi.waitFor(() => expect(given.toldModel()).toContain("Open the Northwind file"));
    for (const listener of given.listeners) {
      listener({ kind: "needs_you", messageId: "msg_2", titles: [], messages: ["The file is ready."], cards: [] });
    }
    await vi.waitFor(() => expect(given.toldModel().at(-1)).toContain("The file is ready."));
  });

  it("sends no sound while muted", async () => {
    const given = await setup();
    const phone = await talking(given);
    phone.send({ type: "muted", on: true });
    phone.socket.send(Buffer.from([1, 0]));
    phone.send({ type: "muted", on: false });
    phone.socket.send(Buffer.from([2, 0]));
    await vi.waitFor(() =>
      expect(given.heard.flatMap((message) => message.realtimeInput ?? [])).toEqual([
        { audioStreamEnd: true },
        { audio: { data: "AgA=", mimeType: "audio/pcm;rate=16000" } },
      ]),
    );
  });
});

describe("a call that drops", () => {
  it("waits for the phone, keeps what was said and goes on", async () => {
    const given = await setup({ times: { returnMs: 2000 } });
    const first = await talking(given);
    first.socket.terminate();
    await vi.waitFor(() => expect(first.closedWith()).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 20));
    given.say(soundOf(Buffer.alloc(48, 5)));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = given.pickUp(callId, Date.now() - agentCallStartMs * 2);
    await vi.waitFor(() => expect(second.sounds).toEqual([Buffer.alloc(48, 5)]));
    expect(second.types().slice(0, 2)).toEqual(["answered", "show"]);
    expect(given.voice.start).toHaveBeenCalledOnce();
  });

  it("is over when the phone does not come back, and does not open again", async () => {
    const given = await setup();
    const phone = await talking(given);
    phone.socket.terminate();
    await vi.waitFor(() => expect(given.calls.busy()).toBe(false));
    expect(given.listeners.size).toBe(0);
    const again = given.pickUp();
    await vi.waitFor(() => expect(again.refusedWith()).toBe(410));
  });

  it("is over at once when the person hangs up, or when the model leaves", async () => {
    const given = await setup({ times: { returnMs: 60_000 } });
    const phone = await talking(given);
    phone.socket.close(1000);
    await vi.waitFor(() => expect(given.calls.busy()).toBe(false));
    const other = await setup();
    const second = await talking(other);
    other.dropModel();
    await vi.waitFor(() => expect(second.closedWith()).toBe(1000));
    expect(second.types().at(-1)).toBe("end");
  });
});

describe("the end of a call", () => {
  it("comes after the goodbye, or after a silence", async () => {
    const given = await setup();
    const phone = await talking(given);
    given.say(calling("call_1", "end_conversation", {}));
    await vi.waitFor(() => expect(phone.closedWith()).toBe(1000));
    const silent = await setup({ times: { silenceMs: 30 } });
    const second = await talking(silent);
    await vi.waitFor(() => expect(second.closedWith()).toBe(1000));
  });

  it("waits longer for an agent that is still working", async () => {
    const given = await setup({ times: { silenceMs: 250, waitingMs: 60_000 } });
    given.voice.ask.mockResolvedValue({ ...nothing, working: true });
    const phone = await talking(given);
    given.say(calling("call_1", "ask_agent", { request: "Prepare the Northwind report" }));
    await vi.waitFor(() => expect(phone.shown()?.phase).toBe("working"));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(phone.closedWith()).toBeNull();
  });
});

describe("a call that does not start", () => {
  it("says why", async () => {
    const given = await setup({
      start: async () => {
        throw new AgentVoiceError("agent_off");
      },
    });
    const phone = given.pickUp();
    await vi.waitFor(() => expect(phone.closedWith()).toBe(1000));
    expect(phone.shown()?.error).toBe("agent_off");
    expect(phone.types()).not.toContain("answered");
  });

  it("tells whoever rang the phone that the person answered, even when the news of the ring comes later", async () => {
    const given = await setup();
    const answered = given.expectCall();
    given.pickUp();
    expect(await answered).toBe(true);
    expect(await given.expectCall()).toBe(true);
  });

  it("refuses a pass that is too old or that it cannot read", async () => {
    const given = await setup();
    const old = given.pickUp(callId, Date.now() - agentCallStartMs - 1000);
    const odd = given.pickUp("short");
    await vi.waitFor(() => expect([old.refusedWith(), odd.refusedWith()]).toEqual([410, 400]));
    expect(given.voice.start).not.toHaveBeenCalled();
  });

  it("ends the call before it when the person calls from another phone", async () => {
    const given = await setup();
    const phone = await talking(given);
    given.pickUp("b".repeat(22));
    await vi.waitFor(() => expect(phone.closedWith()).toBe(1000));
    await vi.waitFor(() => expect(given.voice.start).toHaveBeenCalledTimes(2));
  });
});
