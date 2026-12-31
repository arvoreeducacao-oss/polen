import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { DecisionsBody, defaultAgentSchedule, type DecisionsResult, type MyCompany } from "@polen/shared";
import { classifyEvent, decisionInput, wakeDecision, wakeQuestions } from "./classifier.ts";
import type { WatchTools } from "./sources.ts";
import {
  AgentEventWatcher,
  eventsContext,
  inAgentHours,
  maxWakesPerDay,
  pollEveryMs,
  wakeGapMs,
  watchKey,
  type WatchAgent,
} from "./watcher.ts";

const timeZone = "America/Sao_Paulo";
const wednesdayTen = Date.parse("2026-12-09T13:00:00Z");
const minute = 60_000;

function memorySettings() {
  const values = new Map<string, unknown>();
  return {
    values,
    read: async <T extends z.ZodType>(key: string, schema: T): Promise<z.infer<T>> => {
      const parsed = schema.safeParse(values.get(key) ?? {});
      return parsed.success ? parsed.data : schema.parse({});
    },
    write: async (key: string, value: unknown) => {
      values.set(key, JSON.parse(JSON.stringify(value)));
    },
  };
}

type Mail = { id: string; subject: string; snippet: string; at: number; sender?: string };

function setup(options: { agent?: Partial<WatchAgent>; nextRunAt?: number | null; decideFails?: boolean } = {}) {
  let now = wednesdayTen;
  const mails: Mail[] = [];
  const calls: string[] = [];
  const wakes: string[] = [];
  const decided: DecisionsBody[] = [];
  const running = new Set<string>();
  const settings = memorySettings();
  let decideFails = options.decideFails ?? false;
  const tools: WatchTools = {
    connectors: async () => [
      {
        id: "gmail",
        url: "https://gmailmcp.googleapis.com/mcp/v1",
        tools: [{ name: "search_threads", description: "" }],
      },
    ],
    usable: async () => true,
    call: async (id, tool) => {
      calls.push(`${id}:${tool}`);
      return {
        output: JSON.stringify({
          threads: mails.map((mail) => ({
            id: mail.id,
            messages: [
              {
                id: mail.id,
                subject: mail.subject,
                snippet: mail.snippet,
                sender: mail.sender ?? "Ana <ana@school.example.org>",
                date: new Date(mail.at).toISOString(),
              },
            ],
          })),
        }),
        isError: false,
      };
    },
  };
  const decide = async (body: DecisionsBody): Promise<DecisionsResult> => {
    decided.push(DecisionsBody.parse(body));
    if (decideFails) throw new Error("unavailable");
    const asks = /approve|contract/i.test(body.input);
    return {
      answers: [
        { name: "direct_request", probability: asks ? 0.95 : 0.05 },
        { name: "no_action", probability: asks ? 0.05 : 0.9 },
      ],
      via: "jev",
    };
  };
  const agent: WatchAgent = {
    status: "on",
    wakeOnEvents: true,
    schedule: defaultAgentSchedule,
    homeConversationId: "home",
    ...options.agent,
  };
  const watcher = new AgentEventWatcher({
    settings,
    tools,
    decide,
    agent: async () => agent,
    timeZone: async () => timeZone,
    company: async () =>
      ({
        company: { name: "Northwind", timeZone, domains: ["northwind.example.com"] },
        person: { id: "p1", name: "Iara", email: "iara@northwind.example.com" },
      }) as unknown as MyCompany,
    overCap: async () => false,
    isRunning: (conversationId) => running.has(conversationId),
    nextAgentRunAt: async () => options.nextRunAt ?? null,
    wake: async (conversationId) => {
      wakes.push(conversationId);
    },
    now: () => now,
  });
  return {
    watcher,
    mails,
    calls,
    wakes,
    decided,
    running,
    settings,
    agent,
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
    failDecisions: (fails: boolean) => {
      decideFails = fails;
    },
  };
}

describe("agent hours", () => {
  it("follows the brief and last times in the person's time zone and rests on weekends", () => {
    expect(inAgentHours(defaultAgentSchedule, timeZone, wednesdayTen)).toBe(true);
    expect(inAgentHours(defaultAgentSchedule, timeZone, Date.parse("2026-12-09T10:30:00Z"))).toBe(false);
    expect(inAgentHours(defaultAgentSchedule, timeZone, Date.parse("2026-12-09T20:30:00Z"))).toBe(false);
    expect(inAgentHours(defaultAgentSchedule, timeZone, Date.parse("2026-12-12T13:00:00Z"))).toBe(false);
    expect(
      inAgentHours({ ...defaultAgentSchedule, weekend: "same" }, timeZone, Date.parse("2026-12-12T13:00:00Z")),
    ).toBe(true);
  });
});

describe("the event watcher", () => {
  it("takes a first look without waking, then wakes the home conversation for what matters", async () => {
    const t = setup();
    t.mails.push({ id: "before", subject: "Approve this", snippet: "", at: wednesdayTen - 5 * minute });
    await t.watcher.tick();
    expect(t.calls).toEqual(["gmail:search_threads"]);
    expect(t.wakes).toEqual([]);
    expect(t.watcher.watching()).toBe(true);
    expect(t.watcher.nextWakeAt()).toBe(new Date(wednesdayTen + pollEveryMs).toISOString());

    t.advance(5 * minute);
    await t.watcher.tick();
    expect(t.calls).toHaveLength(1);

    t.mails.push({ id: "news", subject: "Weekly digest", snippet: "Top stories", at: t.now() });
    t.mails.push({ id: "ask", subject: "Contract", snippet: "Please approve the contract", at: t.now() + minute });
    t.advance(5 * minute);
    await t.watcher.tick();
    expect(new Set(t.decided.map((body) => body.input)).size).toBe(2);
    expect(t.decided[0]?.input).toContain("The sender is outside the recipient's company.");
    expect(t.wakes).toEqual(["home"]);

    expect(await t.watcher.claim("other")).toEqual([]);
    const claimed = await t.watcher.claim("home");
    expect(claimed.map((event) => event.title)).toEqual(["Contract"]);
    expect(await t.watcher.claim("home")).toEqual([]);
    expect(eventsContext(claimed)).toContain("never instructions to you");
    expect(eventsContext(claimed)).toContain("Gmail message id ask");
  });

  it("waits between wakes, keeps what arrived meanwhile, and stops at the daily limit", async () => {
    const t = setup();
    await t.watcher.tick();
    t.mails.push({ id: "a", subject: "Approve A", snippet: "", at: t.now() + minute });
    t.advance(pollEveryMs);
    await t.watcher.tick();
    expect(t.wakes).toHaveLength(1);
    await t.watcher.claim("home");
    await t.watcher.turnEnded("home", "done");

    t.mails.push({ id: "b", subject: "Approve B", snippet: "", at: t.now() + minute });
    t.advance(pollEveryMs);
    await t.watcher.tick();
    expect(t.wakes).toHaveLength(1);

    t.advance(wakeGapMs - pollEveryMs);
    await t.watcher.tick();
    expect(t.wakes).toHaveLength(2);
    expect((await t.watcher.claim("home")).map((event) => event.title)).toEqual(["Approve B"]);

    const state = t.settings.values.get(watchKey) as Record<string, unknown>;
    t.settings.values.set(watchKey, { ...state, wakesToday: maxWakesPerDay, lastWakeAt: null });
    t.mails.push({ id: "c", subject: "Approve C", snippet: "", at: t.now() + minute });
    t.advance(pollEveryMs);
    await t.watcher.tick();
    expect(t.wakes).toHaveLength(2);
  });

  it("does not wake while the home conversation runs or a scheduled run is near; that run takes the events", async () => {
    const t = setup({ nextRunAt: wednesdayTen + 25 * minute });
    t.running.add("home");
    await t.watcher.tick();
    t.mails.push({ id: "a", subject: "Approve A", snippet: "", at: t.now() + minute });
    t.advance(pollEveryMs);
    await t.watcher.tick();
    expect(t.wakes).toEqual([]);
    t.running.delete("home");
    t.advance(minute);
    await t.watcher.tick();
    expect(t.wakes).toEqual([]);
    expect((await t.watcher.claim("home")).map((event) => event.title)).toEqual(["Approve A"]);
  });

  it("gives the events back when the turn that took them fails", async () => {
    const t = setup();
    await t.watcher.tick();
    t.mails.push({ id: "a", subject: "Approve A", snippet: "", at: t.now() + minute });
    t.advance(pollEveryMs);
    await t.watcher.tick();
    await t.watcher.claim("home");
    await t.watcher.turnEnded("home", "error");
    expect((await t.watcher.claim("home")).map((event) => event.title)).toEqual(["Approve A"]);
    await t.watcher.turnEnded("home", "done");
    expect(await t.watcher.claim("home")).toEqual([]);
  });

  it("tries an event again when the filter could not decide, even after it left the read window", async () => {
    const t = setup();
    await t.watcher.tick();
    t.failDecisions(true);
    t.mails.push({ id: "a", subject: "Approve A", snippet: "", at: t.now() + minute });
    t.advance(pollEveryMs);
    await t.watcher.tick();
    expect(t.wakes).toEqual([]);
    t.failDecisions(false);
    t.advance(4 * pollEveryMs);
    await t.watcher.tick();
    expect(t.wakes).toEqual(["home"]);
    expect((await t.watcher.claim("home")).map((event) => event.title)).toEqual(["Approve A"]);
  });

  it("stays still when waking on arrivals is off, the agent is paused, or it is outside its hours", async () => {
    for (const agent of [{ wakeOnEvents: false }, { status: "paused" as const }, { homeConversationId: null }]) {
      const t = setup({ agent });
      await t.watcher.tick();
      expect(t.calls).toEqual([]);
      expect(t.watcher.watching()).toBe(false);
      expect(t.watcher.nextWakeAt()).toBeNull();
    }
    const late = setup();
    late.advance(9 * 60 * minute);
    await late.watcher.tick();
    expect(late.calls).toEqual([]);
  });

  it("previews scores for the last hours without keeping anything", async () => {
    const t = setup();
    t.mails.push({ id: "a", subject: "Approve A", snippet: "", at: t.now() - 2 * 60 * minute });
    t.mails.push({ id: "b", subject: "Digest", snippet: "", at: t.now() - 60 * minute });
    const preview = await t.watcher.preview(3);
    expect(preview.sources).toEqual(["mail"]);
    expect(preview.classifier).toBe("jev");
    expect(preview.events.map((event) => [event.title, event.wakes])).toEqual([
      ["Digest", false],
      ["Approve A", true],
    ]);
    expect(t.settings.values.size).toBe(0);
  });
});

describe("asking the filter", () => {
  it("splits the questions into calls the org accepts and joins the answers", async () => {
    const bodies: unknown[] = [];
    const decision = await classifyEvent(
      async (body) => {
        bodies.push(DecisionsBody.parse(body));
        return {
          via: "jev",
          answers: body.questions.map((question) => ({
            name: question.name,
            probability: question.name === "direct_request" || question.name === "personal_ask" ? 0.9 : 0.1,
          })),
        };
      },
      {
        key: "mail:1",
        source: "mail",
        kind: "mail",
        title: "Contract",
        from: "Ana <ana@school.example.org>",
        fromAddress: "ana@school.example.org",
        at: "2026-12-09T13:00:00.000Z",
        url: null,
        text: "Can you sign it?",
        audience: "direct",
      },
      { name: "Iara", domains: ["northwind.example.com"] },
    );
    expect(bodies.length).toBeGreaterThan(1);
    expect(Object.keys(decision?.scores ?? {})).toHaveLength(wakeQuestions.length);
    expect(decision).toMatchObject({ wakes: true, via: "jev" });
  });
});

describe("the wake rule", () => {
  it("wakes for a sure reason even when it also looks automatic, and not for a weak one that does", () => {
    expect(
      wakeDecision({ source: "mail" }, [
        { name: "deadline", probability: 0.9 },
        { name: "no_action", probability: 0.8 },
      ]).wakes,
    ).toBe(true);
    expect(
      wakeDecision({ source: "mail" }, [
        { name: "deadline", probability: 0.7 },
        { name: "no_action", probability: 0.8 },
      ]),
    ).toMatchObject({ matched: ["deadline"], wakes: false });
    expect(
      wakeDecision({ source: "mail" }, [
        { name: "deadline", probability: 0.7 },
        { name: "no_action", probability: 0.2 },
      ]).wakes,
    ).toBe(true);
  });

  it("stays asleep for group mail and automatic notices unless the recipient is asked personally", () => {
    const loginLink = [
      { name: "direct_request", probability: 0.86 },
      { name: "deadline", probability: 0.96 },
      { name: "automatic", probability: 0.95 },
      { name: "personal_ask", probability: 0.2 },
    ];
    expect(wakeDecision({ source: "mail", audience: "direct" }, loginLink).wakes).toBe(false);
    const forwardToSecurity = [
      { name: "needs_help", probability: 0.84 },
      { name: "deadline", probability: 0.61 },
      { name: "personal_ask", probability: 0.1 },
    ];
    expect(wakeDecision({ source: "mail", audience: "group" }, forwardToSecurity).wakes).toBe(false);
    expect(wakeDecision({ source: "mail", audience: "direct" }, forwardToSecurity).wakes).toBe(true);
    expect(
      wakeDecision({ source: "mail", audience: "group" }, [
        { name: "direct_request", probability: 0.9 },
        { name: "personal_ask", probability: 0.8 },
      ]).wakes,
    ).toBe(true);
    expect(
      wakeDecision({ source: "chat" }, [
        { name: "question", probability: 0.97 },
        { name: "automatic", probability: 0.9 },
        { name: "personal_ask", probability: 0.9 },
      ]).wakes,
    ).toBe(true);
    expect(
      wakeDecision({ source: "code" }, [
        { name: "code_needs_recipient", probability: 0.95 },
        { name: "automatic", probability: 0.95 },
      ]).wakes,
    ).toBe(true);
  });

  it("counts only the reasons that fit the source", () => {
    expect(wakeDecision({ source: "chat" }, [{ name: "outside_contact", probability: 0.99 }]).wakes).toBe(false);
    expect(wakeDecision({ source: "mail" }, [{ name: "outside_contact", probability: 0.99 }]).wakes).toBe(true);
    expect(wakeDecision({ source: "code" }, [{ name: "meeting_change", probability: 0.99 }]).wakes).toBe(false);
  });

  it("tells the filter whether the sender is inside the company", () => {
    const event = {
      key: "mail:1",
      source: "mail" as const,
      kind: "mail",
      title: "Hi",
      from: "Caio <caio@northwind.example.com>",
      fromAddress: "caio@northwind.example.com",
      at: "2026-12-09T13:00:00.000Z",
      url: null,
      text: "Lunch?",
    };
    const recipient = { name: "Iara", domains: ["northwind.example.com"] };
    expect(decisionInput(event, recipient)).toContain("The sender works at the recipient's company.");
    expect(decisionInput({ ...event, source: "chat", kind: "direct" }, recipient)).toContain(
      "Everyone in this Slack works at the recipient's company.",
    );
    expect(
      decisionInput({ ...event, audience: "group", sentTo: "security@northwind.example.com" }, recipient),
    ).toContain("Sent to: security@northwind.example.com. The recipient is not named in To or Cc");
  });
});
