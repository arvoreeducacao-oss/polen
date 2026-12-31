import { describe, expect, it } from "vitest";
import {
  agentBubbles,
  type AgentDone,
  type AgentSubject,
  type AgentUpcoming,
  type Approval,
  type Message,
} from "@polen/shared";
import { quoteExcerpt } from "../../../components/quote-excerpt.ts";
import {
  agentReactions,
  approvalDraft,
  chatMessage,
  initials,
  latestReceipt,
  showsToPerson,
  subjectGroups,
  subjectStatus,
  threadItems,
  worksOnItsOwn,
  upcomingLabel,
} from "./model.ts";

function subject(id: string, state: AgentSubject["state"], waitingApprovals = 0): AgentSubject {
  return {
    id,
    conversationId: `conv_${id}`,
    title: `Subject ${id}`,
    icon: "mail",
    state,
    statusLine: "",
    sources: [],
    people: [],
    waitingApprovals,
    createdAt: "2026-12-05T10:00:00.000Z",
    updatedAt: `2026-12-05T10:0${id}:00.000Z`,
    doneAt: null,
    themeId: null,
  };
}

function message(id: string, role: "user" | "assistant", text: string, createdAt: string): Message {
  return {
    id,
    conversationId: "home",
    role,
    parts: [{ type: "text", text }],
    model: null,
    modelLabel: null,
    connectionLabel: null,
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt,
  };
}

function done(id: string, at: string): AgentDone {
  return { id, subjectId: null, conversationId: "home", kind: "action", text: `did ${id}`, at, undoneAt: null };
}

function approval(title: string, source: string, input: unknown): Approval {
  return {
    id: "appr_1",
    conversationId: "home",
    messageId: null,
    kind: "tool",
    title,
    detail: JSON.stringify(input, null, 2),
    source,
    status: "pending",
    decision: null,
    sessionAllowed: false,
    alwaysAllowed: true,
    createdAt: "2026-12-05T10:00:00.000Z",
  };
}

describe("subjectGroups", () => {
  it("puts subjects with a waiting ok first, even when the agent marked them working", () => {
    const groups = subjectGroups([
      subject("1", "working"),
      subject("2", "needs_you"),
      subject("3", "working", 1),
      subject("4", "waiting"),
      subject("5", "done"),
    ]);
    expect(groups.needsYou.map((item) => item.id)).toEqual(["3", "2"]);
    expect(groups.moving.map((item) => item.id)).toEqual(["4", "1"]);
    expect(groups.done.map((item) => item.id)).toEqual(["5"]);
  });

  it("keeps in done only the subjects closed today in the person's time zone", () => {
    const closedAt = (id: string, doneAt: string) => ({ ...subject(id, "done"), doneAt });
    const groups = subjectGroups(
      [
        closedAt("1", "2026-12-14T03:30:00.000Z"),
        closedAt("2", "2026-12-14T02:30:00.000Z"),
        closedAt("3", "2026-12-08T15:00:00.000Z"),
        closedAt("4", "not a date"),
      ],
      { now: new Date("2026-12-14T20:00:00.000Z"), timeZone: "America/Sao_Paulo" },
    );
    expect(groups.done.map((item) => item.id)).toEqual(["1"]);
  });
});

describe("subjectStatus", () => {
  it("says it is working only while a turn runs in the subject", () => {
    expect(subjectStatus(subject("1", "working"), true)).toEqual({
      tone: "busy",
      label: "personalAgent.state.working",
      statusLine: null,
    });
    expect(subjectStatus(subject("1", "working"), false)).toMatchObject({
      tone: "plain",
      label: "personalAgent.state.idle",
    });
    expect(subjectStatus(subject("2", "working", 1), true)).toMatchObject({ tone: "need" });
    expect(subjectStatus(subject("3", "waiting"), false)).toMatchObject({ label: "personalAgent.state.waiting" });
    expect(subjectStatus(subject("4", "done"), true)).toMatchObject({ tone: "done" });
  });
});

describe("threadItems", () => {
  it("leaves the runs the agent starts out of the conversation and groups what it did alone between turns", () => {
    const items = threadItems(
      [
        message("m1", "user", "[agent:brief]", "2026-12-05T11:00:00.000Z"),
        message("m2", "assistant", "Bom dia", "2026-12-05T11:00:01.000Z"),
        message("m3", "user", "Manda pra Renata", "2026-12-05T11:30:00.000Z"),
        message("m4", "assistant", "Envio por você?", "2026-12-05T11:30:01.000Z"),
      ],
      [],
      [
        done("d1", "2026-12-05T11:00:10.000Z"),
        done("d2", "2026-12-05T11:00:20.000Z"),
        done("d3", "2026-12-05T11:31:00.000Z"),
      ],
    );
    expect(items.map((item) => item.kind)).toEqual(["assistant", "did", "user", "assistant", "did"]);
    const first = items[1];
    expect(first?.kind === "did" ? first.done.map((entry) => entry.id) : []).toEqual(["d1", "d2"]);
  });

  it("opens a subject straight into the agent's answer", () => {
    const items = threadItems(
      [
        message("m1", "user", "[agent:open]", "2026-12-05T12:00:00.000Z"),
        message("m2", "assistant", "Entendi", "2026-12-05T12:00:01.000Z"),
      ],
      [],
      [],
    );
    expect(items).toMatchObject([{ kind: "assistant", id: "m2", own: false }]);
  });

  it("names what the person started instead of showing the trigger", () => {
    const text = "[agent:start]\nChase Northwind\nNo answer since Tuesday.";
    expect(threadItems([message("m1", "user", text, "2026-12-05T12:00:00.000Z")], [], [])).toMatchObject([
      { kind: "started", title: "Chase Northwind" },
    ]);
  });

  it("shows of a run the agent started only what it sent, even while it still works", () => {
    const working: Message = {
      ...message("m2", "assistant", "", "2026-12-05T12:00:01.000Z"),
      status: "streaming",
      parts: [{ type: "reasoning", text: "lendo o Slack" }, tool("c1", "slack_read", {}, "{}")],
    };
    const asked = message("m1", "user", "[agent:check]", "2026-12-05T12:00:00.000Z");
    expect(threadItems([asked, working], [], [])).toEqual([]);

    const sent = tool("c2", "agent_message", { text: "A Renata respondeu." }, "Sent.");
    const notice = {
      type: "notice" as const,
      code: "limit_switched" as const,
      fromLabel: "Opus",
      toLabel: "Sonnet",
      resetsAt: null,
    };
    const profile = {
      ...tool("c3", "code_me", {}, "{}"),
      app: { id: "app_1", connectorName: "Northwind Code", title: "My profile", prefersBorder: true },
    };
    const spoke = { ...working, parts: [notice, ...working.parts, profile, sent] };
    const [item] = threadItems([asked, spoke], [], []);
    expect(item).toMatchObject({ kind: "assistant", own: true, message: { status: "done", parts: [sent] } });
  });

  it("says a run of its own failed only while it is the latest", () => {
    const failed: Message = {
      ...message("m2", "assistant", "", "2026-12-05T12:00:01.000Z"),
      status: "error",
      errorCode: "limit_reached",
      parts: [{ type: "reasoning", text: "lendo o Slack" }],
    };
    const first = message("m1", "user", "[agent:check]", "2026-12-05T12:00:00.000Z");
    expect(threadItems([first, failed], [], [])).toMatchObject([
      { kind: "assistant", message: { status: "error", parts: [] } },
    ]);
    const next = message("m3", "user", "[agent:check]", "2026-12-05T15:00:00.000Z");
    const silent: Message = { ...message("m4", "assistant", "", "2026-12-05T15:00:01.000Z"), parts: [] };
    expect(threadItems([first, failed, next, silent], [], [])).toEqual([]);
  });

  it("places notes by time", () => {
    const items = threadItems(
      [message("m1", "user", "E a pauta?", "2026-12-05T12:00:00.000Z")],
      [{ id: "n1", subjectId: "s1", text: "O Paulo chamou", at: "2026-12-05T11:00:00.000Z" }],
      [],
    );
    expect(items.map((item) => item.kind)).toEqual(["note", "user"]);
  });
});

describe("approvalDraft", () => {
  it("reads an e-mail draft", () => {
    const draft = approvalDraft(
      approval("Gmail · Send email", "Gmail", {
        to: ["renata@northwind.example"],
        subject: "Prazo dos kits",
        body: "<p>Oi, Renata!</p><p>Os kits saem no dia 6.</p>",
      }),
    );
    expect(draft.kind).toBe("email");
    expect(draft.to).toBe("renata@northwind.example");
    expect(draft.subject).toBe("Prazo dos kits");
    expect(draft.body).toBe("Oi, Renata!\n\nOs kits saem no dia 6.");
  });

  it("reads a calendar answer and keeps unknown fields short", () => {
    const draft = approvalDraft(
      approval("Google Calendar · Respond to event", "Google Calendar", {
        eventId: "evt_1",
        summary: "Renovação 2027",
        start: { dateTime: "2026-12-11T10:00:00-03:00" },
        response: "accepted",
      }),
    );
    expect(draft.kind).toBe("event");
    expect(draft.subject).toBe("Renovação 2027");
    expect(draft.when).toBe("2026-12-11T10:00:00-03:00");
    expect(draft.fields).toEqual([
      { label: "Event Id", value: "evt_1" },
      { label: "Response", value: "accepted" },
    ]);
  });

  it("falls back to other for a detail that is not JSON", () => {
    const draft = approvalDraft({ ...approval("Northwind · Run", "Northwind", {}), detail: "plain text" });
    expect(draft).toMatchObject({ kind: "other", to: null, body: null, fields: [] });
  });
});

describe("upcomingLabel", () => {
  const base: AgentUpcoming = { at: "", kind: "check", title: "", subjectId: null, taskId: null };
  const options = {
    locale: "pt-BR",
    timeZone: "America/Sao_Paulo",
    now: new Date("2026-12-05T13:00:00.000Z"),
    dayLabel: (day: string) => `Dia ${day}`,
  };

  it("shows only the time today, the weekday this week and the day after that", () => {
    expect(upcomingLabel({ ...base, at: "2026-12-05T17:00:00.000Z" }, options)).toBe("14:00");
    expect(upcomingLabel({ ...base, at: "2026-12-10T12:30:00.000Z" }, options)).toMatch(/^Qui 09:30$/);
    expect(upcomingLabel({ ...base, at: "2026-12-20T12:00:00.000Z" }, options)).toBe("Dia 20");
  });
});

describe("initials", () => {
  it("takes the first and last names", () => {
    expect(initials("Paulo Mendes")).toBe("PM");
    expect(initials("caio")).toBe("C");
    expect(initials("  ")).toBe("?");
  });
});

function tool(id: string, name: string, input: unknown, output: string | null, status: "done" | "error" = "done") {
  return { type: "tool" as const, id, name, title: null, input, output, status };
}

describe("chatMessage", () => {
  it("turns each sent message into its own bubble and drops the final text", () => {
    const answer: Message = {
      ...message("a1", "assistant", "hidden summary", "2026-12-05T10:01:00.000Z"),
      parts: [
        tool("c1", "agent_message", { text: "Bom dia." }, "Sent."),
        tool("c2", "agent_subject", { title: "Renovação" }, "{}"),
        tool("c3", "agent_message", { text: "Posso enviar?" }, "Sent."),
        { type: "text", text: "hidden summary" },
      ],
    };
    const parts = chatMessage(answer).parts;
    expect(parts.map((part) => (part.type === "text" ? part.text : part.type === "tool" ? part.name : ""))).toEqual([
      "Bom dia.",
      "agent_subject",
      "Posso enviar?",
    ]);
  });

  it("leaves nothing to show when the agent only reacted", () => {
    const answer: Message = {
      ...message("a1", "assistant", "", "2026-12-05T10:01:00.000Z"),
      parts: [tool("c1", "agent_react", { emoji: "👍" }, JSON.stringify({ reacted_to: "u1" }))],
    };
    expect(chatMessage(answer).parts).toEqual([]);
  });

  it("never shows the text the agent writes while its turn runs", () => {
    const answer: Message = {
      ...message("a1", "assistant", "Não há nada para você fazer agora.", "2026-12-05T10:01:00.000Z"),
      status: "streaming",
    };
    expect(chatMessage(answer).parts).toEqual([]);
  });

  it("keeps an answer written the old way", () => {
    const answer = message("a1", "assistant", "Pronto.", "2026-12-05T10:01:00.000Z");
    expect(chatMessage(answer)).toBe(answer);
  });
});

describe("agentBubbles", () => {
  const sent = (id: string, text: string, status: "done" | "error" = "done") => ({
    type: "tool" as const,
    id,
    name: "agent_message",
    title: null,
    input: { text },
    output: "Sent.",
    status,
  });

  it("names each bubble in the order the conversation shows them", () => {
    const base = message("a1", "assistant", "Hidden plain text", "2026-12-05T11:00:00.000Z");
    const several: Message = {
      ...base,
      parts: [sent("call_1", "Booked."), ...base.parts, sent("call_2", "Too long", "error"), sent("call_3", "Invite?")],
    };
    const plain: Message = { ...base, parts: [...base.parts, { type: "text", text: "Second block" }] };
    expect(agentBubbles(several).map((bubble) => bubble.id)).toEqual(["call_1", "call_3"]);
    expect(agentBubbles(plain).map((bubble) => bubble.id)).toEqual(["text:0", "text:1"]);
    for (const shown of [several, plain, { ...several, status: "streaming" as const }])
      expect(agentBubbles(shown).map((bubble) => bubble.text)).toEqual(
        chatMessage(shown).parts.flatMap((part) => (part.type === "text" ? [part.text] : [])),
      );
    expect(agentBubbles({ ...plain, role: "user" })).toEqual([]);
  });

  it("shows a corrected message in the place of the wrong one", () => {
    const answer: Message = {
      ...message("a1", "assistant", "", "2026-12-05T11:00:00.000Z"),
      parts: [
        tool("c1", "agent_message", { text: "Ana waits for you." }, "Sent."),
        tool("c2", "agent_message", { text: "The review is on Thursday." }, "Sent."),
        tool("c3", "agent_notebook", { text: "Review on Friday." }, "Written."),
        tool("c4", "agent_message", { text: "The review is on Friday.", replaces_last: true }, "Sent."),
      ],
    };
    expect(agentBubbles(answer)).toEqual([
      { id: "c1", text: "Ana waits for you." },
      { id: "c4", text: "The review is on Friday." },
    ]);
    expect(chatMessage(answer).parts.flatMap((part) => (part.type === "text" ? [part.text] : []))).toEqual([
      "Ana waits for you.",
      "The review is on Friday.",
    ]);
  });

  it("quotes the words without their markup", () => {
    expect(quoteExcerpt("**Booked** for [Monday](https://example.com), see:\n- room `A`\n- 10 people")).toBe(
      "Booked for Monday, see: room A 10 people",
    );
  });
});

describe("agentReactions", () => {
  it("maps each reaction to the person's message it answered", () => {
    const answer: Message = {
      ...message("a1", "assistant", "", "2026-12-05T10:01:00.000Z"),
      parts: [
        tool("c1", "agent_react", { emoji: "👍" }, JSON.stringify({ reacted_to: "u1" })),
        tool("c2", "agent_react", { emoji: "🎉" }, "There is no message from the person to react to.", "error"),
      ],
    };
    expect([...agentReactions([answer])]).toEqual([["u1", "👍"]]);
  });
});

describe("latestReceipt", () => {
  const person = message("u1", "user", "valeu", "2026-12-05T10:00:00.000Z");
  const second = message("u2", "user", "e manda hoje", "2026-12-05T10:00:05.000Z");

  it("says sent while the agent has not started, and seen once it starts", () => {
    expect(latestReceipt([person, second], false)).toEqual({ messageId: "u2", seen: false });
    expect(latestReceipt([person, second], true)).toEqual({ messageId: "u2", seen: true });
    const answer = message("a1", "assistant", "Combinado.", "2026-12-05T10:00:09.000Z");
    expect(latestReceipt([person, answer], false)).toEqual({ messageId: "u1", seen: true });
  });

  it("ignores runs started by the schedule", () => {
    expect(latestReceipt([message("u1", "user", "[agent:brief]", "2026-12-05T08:00:00.000Z")], false)).toBeNull();
  });
});

describe("worksOnItsOwn", () => {
  const live = (id: string, at: string): Message => ({
    ...message(id, "assistant", "", at),
    status: "streaming",
    parts: [],
  });

  it("tells a run of its own from an answer to the person", () => {
    const check = message("u1", "user", "[agent:check]", "2026-12-05T10:00:00.000Z");
    const person = message("u2", "user", "e a pauta?", "2026-12-05T10:05:00.000Z");
    const open = message("u3", "user", "[agent:open]", "2026-12-05T10:06:00.000Z");
    expect(worksOnItsOwn([check])).toBe(true);
    expect(worksOnItsOwn([check, live("a1", "2026-12-05T10:00:01.000Z")])).toBe(true);
    expect(worksOnItsOwn([check, live("a1", "2026-12-05T10:00:01.000Z"), person])).toBe(true);
    expect(worksOnItsOwn([check, person])).toBe(false);
    expect(worksOnItsOwn([person, live("a2", "2026-12-05T10:05:01.000Z")])).toBe(false);
    expect(worksOnItsOwn([open])).toBe(false);
    expect(worksOnItsOwn([])).toBe(false);
  });
});

describe("showsToPerson", () => {
  it("hides a finished run that sent nothing, and keeps one that sent a message or is still running", () => {
    const silent: Message = {
      ...message("a1", "assistant", "", "2026-12-05T08:10:00.000Z"),
      parts: [{ type: "reasoning", text: "Nada para a pessoa." }, tool("c1", "gmail__read", {}, "{}")],
    };
    expect(showsToPerson(chatMessage(silent))).toBe(false);
    expect(showsToPerson({ ...silent, status: "streaming" })).toBe(true);
    const sent: Message = { ...silent, parts: [tool("c2", "agent_message", { text: "Chegou o contrato." }, "Sent.")] };
    expect(showsToPerson(chatMessage(sent))).toBe(true);
  });
});
