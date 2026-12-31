import { afterEach, describe, expect, it, vi } from "vitest";
import {
  agentCallRingsMs,
  defaultAgentCallChoices,
  type AgentCallChoices,
  type AgentCallRequest,
  type AgentPushEvent,
} from "@polen/shared";
import type { AgentRinger } from "../../notify/agent-ringer.ts";
import { AgentCaller, agentCallTool, type RingBook } from "./calls.ts";
import { AgentCalls } from "./voice/agent-calls.ts";

const id = "b".repeat(22);
const home = "conv_home";
const proposal = { topic: "the proposal expires at 11", reason: "due" as const };

afterEach(() => vi.useRealTimers());

function setup(options: { choices?: Partial<AgentCallChoices>; clock?: string; ringing?: boolean } = {}) {
  let clock = Date.parse(options.clock ?? "2026-12-30T13:00:00Z");
  let subject: string | null = "subj_boreal";
  const kept = new Map<string, unknown>();
  const rung: Parameters<AgentRinger["ring"]>[0][] = [];
  const stopped: string[] = [];
  const missed: AgentPushEvent[] = [];
  let over: ((answered: boolean) => void) | null = null;
  const book: RingBook = {
    expect: (call, forMs, settled) => {
      expect([call, forMs]).toEqual([id, agentCallRingsMs]);
      over = settled;
    },
  };
  let choices: AgentCallChoices = { ...defaultAgentCallChoices, enabled: true, ...options.choices };
  const caller = new AgentCaller({
    settings: {
      read: (async (key: string, schema: { parse: (value: unknown) => unknown }) =>
        schema.parse(kept.get(key) ?? {})) as never,
      write: async (key, value) => void kept.set(key, value),
    },
    choices: async () => choices,
    person: async () => ({ timeZone: "America/Sao_Paulo", locale: "pt-BR" }),
    subjectOf: async () => subject,
    ringer: {
      ring: async (call) => {
        rung.push(call);
        return { id, ringing: options.ringing ?? true };
      },
      stop: async (call) => void stopped.push(call),
    },
    book,
    now: () => clock,
  });
  const ring = (call: AgentCallRequest) =>
    caller.ring({ kind: "needs_you", messageId: "msg_1", titles: ["Boreal"], path: "/agents", call }, async (event) => {
      missed.push(event);
    });
  const callAbout = async (call: Omit<AgentCallRequest, "subjectId">) => {
    const refusal = await caller.ask(home, call);
    const asked = caller.take(home);
    return refusal ?? (asked ? ring(asked) : "nothing asked");
  };
  return {
    caller,
    ring,
    callAbout,
    choose: (next: Partial<AgentCallChoices>) => {
      choices = { ...choices, ...next };
    },
    rung,
    stopped,
    missed,
    answer: (answered: boolean) => over?.(answered),
    setClock: (iso: string) => {
      clock = Date.parse(iso);
    },
    setSubject: (next: string | null) => {
      subject = next;
    },
  };
}

describe("a call from the agent", () => {
  it("rings with the topic, and what the agent wrote opens the talk", async () => {
    const { callAbout, rung, answer, missed, stopped, caller } = setup();
    expect(await callAbout(proposal)).toBe(true);
    expect(rung).toEqual([
      { topic: proposal.topic, messageId: "msg_1", locale: "pt-BR", path: "/agents/voice?say=msg_1" },
    ]);
    expect(await caller.context()).toContain("the proposal expires at 11 · still ringing");
    answer(true);
    await vi.waitFor(async () => expect(await caller.context()).toContain("they answered"));
    expect([missed, stopped]).toEqual([[], []]);
  });

  it("stops and becomes a notice when nobody answers", async () => {
    const { callAbout, answer, missed, stopped, caller } = setup();
    await callAbout(proposal);
    answer(false);
    await vi.waitFor(async () => expect(await caller.context()).toContain("they did not answer"));
    expect(stopped).toEqual([id]);
    expect(missed).toEqual([
      expect.objectContaining({ kind: "called", titles: [proposal.topic], messageId: "msg_1", path: "/agents" }),
    ]);
  });

  it("falls back to the ordinary notice when no phone rings", async () => {
    const { callAbout, caller } = setup({ ringing: false });
    expect(await callAbout(proposal)).toBe(false);
    expect(await caller.context()).toContain("You did not call them yet.");
  });

  it("happens once for each matter, unless the person asks", async () => {
    const { callAbout, setSubject, setClock } = setup();
    expect(await callAbout(proposal)).toBe(true);
    expect(await callAbout({ ...proposal, topic: "the proposal, again" })).toMatch(/already called/);
    expect(await callAbout({ topic: "the summary of the day", reason: "asked" })).toBe(true);
    setSubject("subj_recife");
    expect(await callAbout({ topic: "the hotel in Recife", reason: "stuck" })).toBe(true);
    setSubject("subj_boreal");
    setClock("2027-01-04T13:00:00Z");
    expect(await callAbout(proposal)).toBe(true);
  });

  it("does not ring when the person turned calls off before the turn ended", async () => {
    const { caller, ring, choose, rung } = setup();
    expect(await caller.ask(home, { topic: "the summary", reason: "asked" })).toBeNull();
    choose({ enabled: false });
    const asked = caller.take(home);
    expect(asked && (await ring(asked))).toBe(false);
    expect(rung).toEqual([]);
  });

  it("rings once when two turns end together about the same matter", async () => {
    const { ring, rung } = setup();
    const asked = { ...proposal, subjectId: "subj_boreal" };
    expect(await Promise.all([ring(asked), ring({ ...asked, topic: "the proposal, again" })])).toEqual([true, false]);
    expect(rung).toHaveLength(1);
  });

  it("respects the hours and the reasons the person chose", async () => {
    const early = setup({ clock: "2026-12-30T10:59:00Z" });
    expect(await early.callAbout(proposal)).toBe("Calls go from 08:00 to 19:00. Write to them instead.");
    expect(await early.callAbout({ topic: "wake up", reason: "asked" })).toBe(true);
    const late = setup({ clock: "2026-12-30T22:00:00Z" });
    expect(await late.callAbout(proposal)).toMatch(/Calls go from/);
    const ready = { topic: "the report is ready", reason: "finished" as const };
    expect(await setup().callAbout(ready)).toMatch(/only for what is due today/);
    expect(await setup({ choices: { onlyPressing: false } }).callAbout(ready)).toBe(true);
  });

  it("never happens while the person did not turn it on", async () => {
    const { callAbout, caller, rung } = setup({ choices: { enabled: false } });
    expect(await callAbout({ topic: "the summary", reason: "asked" })).toMatch(/did not turn on calls/);
    expect(await caller.context()).toBeNull();
    expect(rung).toEqual([]);
  });

  it("is asked through a tool that says why it was refused", async () => {
    const tool = agentCallTool(setup({ choices: { enabled: false } }).caller);
    const context = { conversationId: home, signal: new AbortController().signal };
    expect(await tool.run(proposal, context)).toMatchObject({ isError: true });
    expect(await tool.run({ topic: "", reason: "bored" }, context)).toMatchObject({ isError: true });
    expect(await agentCallTool(setup().caller).run(proposal, context)).toMatchObject({ isError: false });
  });
});

describe("the calls the engine expects", () => {
  const calls = () => new AgentCalls({ voice: {} as never });

  it("keep the computer awake while the phone rings, and end when nobody answers", () => {
    vi.useFakeTimers();
    const book = calls();
    const over = vi.fn();
    book.expect(id, 1000, over);
    expect(book.busy()).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(over.mock.calls).toEqual([[false]]);
    expect(book.busy()).toBe(false);
  });

  it("forget the phone when the engine closes", () => {
    vi.useFakeTimers();
    const book = calls();
    const over = vi.fn();
    book.expect(id, 1000, over);
    book.close();
    vi.advanceTimersByTime(2000);
    expect(over).not.toHaveBeenCalled();
  });
});
