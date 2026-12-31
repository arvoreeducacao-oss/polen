import type { MessagePart } from "@polen/shared";
import { describe, expect, it } from "vitest";
import type { StoredMessage } from "../../chat/repository.ts";
import type { ProviderRound } from "../../providers/types.ts";
import { leanHistory, maxSaidExchanges, openedApps, ownMessageOutcomes } from "./history.ts";

const now = Date.parse("2026-12-14T14:00:00.000Z");

let seq = 0;

function stored(role: "user" | "assistant", at: string, more: Partial<StoredMessage>): StoredMessage {
  seq += 1;
  return {
    id: `msg_${seq}`,
    conversationId: "conv_home",
    role,
    parts: [],
    model: null,
    modelLabel: null,
    connectionLabel: null,
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    auto: null,
    hints: [],
    createdAt: at,
    finishedAt: at,
    seq,
    rounds: [],
    ...more,
  };
}

function asked(text: string, at: string): StoredMessage {
  return stored("user", at, { parts: [{ type: "text", text }] });
}

function sentPart(text: string): MessagePart {
  return {
    type: "tool",
    id: `call_${text.length}`,
    name: "agent_message",
    title: null,
    input: { text },
    output: "Sent.",
    status: "done",
  };
}

function worked(output: string): ProviderRound {
  return {
    text: "",
    toolCalls: [{ id: "call_read", name: "gmail_read", input: {} }],
    toolResults: [{ toolCallId: "call_read", output, isError: false }],
    native: null,
  };
}

function answered(at: string, texts: string[], work = "a long thread"): StoredMessage {
  return stored("assistant", at, { parts: texts.map(sentPart), rounds: [worked(work)] });
}

function saidIn(messages: StoredMessage[]): string[] {
  return messages.flatMap((message) =>
    message.rounds.flatMap((round) =>
      round.toolCalls.flatMap((call) =>
        call.name === "agent_message" ? [String((call.input as { text: string }).text)] : [],
      ),
    ),
  );
}

describe("leanHistory", () => {
  it("leaves out runs that said nothing, and keeps only what the others said in a run of its own", () => {
    const history = [
      asked("[agent:check]", "2026-12-14T11:00:00.000Z"),
      answered("2026-12-14T11:01:00.000Z", []),
      asked("[agent:event]", "2026-12-14T12:00:00.000Z"),
      answered("2026-12-14T12:01:00.000Z", ["Ana waits for the contract."]),
      asked("[agent:check]", "2026-12-14T14:00:00.000Z"),
    ];
    const lean = leanHistory(history, { now, ownRun: true });
    expect(lean.map((message) => message.id)).toEqual([history[2]?.id, history[3]?.id, history[4]?.id]);
    expect(saidIn(lean)).toEqual(["Ana waits for the contract."]);
    expect(JSON.stringify(lean.map((message) => message.rounds))).not.toContain("a long thread");
  });

  it("keeps the latest work whole while the person talks, up to a budget", () => {
    const history = [
      asked("[agent:brief]", "2026-12-14T11:00:00.000Z"),
      answered("2026-12-14T11:01:00.000Z", ["The prep doc is ready."], "x".repeat(200_000)),
      asked("[agent:check]", "2026-12-14T12:00:00.000Z"),
      answered("2026-12-14T12:01:00.000Z", ["Shall I send the reminder?"], "the draft for Ana"),
      asked("send it", "2026-12-14T14:00:00.000Z"),
    ];
    const lean = leanHistory(history, { now, ownRun: false });
    const rounds = JSON.stringify(lean.map((message) => message.rounds));
    expect(rounds).toContain("the draft for Ana");
    expect(rounds).not.toContain("xxxx");
    expect(saidIn(lean)).toEqual(["The prep doc is ready."]);
  });

  it("keeps the person's words, the latest exchanges, and one of each repeated trigger", () => {
    const old = Array.from({ length: maxSaidExchanges + 6 }, (_, index) => [
      asked(`question ${index}`, "2026-12-13T12:00:00.000Z"),
      answered("2026-12-13T12:01:00.000Z", [`answer ${index}`]),
    ]).flat();
    const lean = leanHistory(
      [
        asked("from last month", "2026-11-02T12:00:00.000Z"),
        answered("2026-11-02T12:01:00.000Z", ["old answer"]),
        ...old,
        asked("[agent:check]", "2026-12-14T11:00:00.000Z"),
        asked("[agent:check]", "2026-12-14T14:00:00.000Z"),
        asked("what now?", "2026-12-14T14:00:00.000Z"),
      ],
      { now, ownRun: false },
    );
    const texts = lean.flatMap((message) =>
      message.role === "user" ? message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])) : [],
    );
    expect(texts).not.toContain("from last month");
    expect(texts.filter((text) => text.startsWith("question"))).toHaveLength(maxSaidExchanges);
    expect(texts.slice(-2)).toEqual(["[agent:check]", "what now?"]);
  });

  it("still brings the last exchanges when the person comes back after weeks", () => {
    const lean = leanHistory(
      [
        asked("how is the renewal?", "2026-11-02T12:00:00.000Z"),
        answered("2026-11-02T12:01:00.000Z", ["Waiting for Ana."]),
        asked("and now?", "2026-12-14T14:00:00.000Z"),
      ],
      { now, ownRun: false },
    );
    expect(lean).toHaveLength(3);
  });
});

describe("ownMessageOutcomes", () => {
  it("says what the person did with each message the agent sent on its own", () => {
    const ignored = answered("2026-12-14T08:01:00.000Z", ["The build is red."]);
    const liked = answered("2026-12-14T11:01:00.000Z", ["The prep doc is ready."]);
    const history = [
      asked("[agent:brief]", "2026-12-14T08:00:00.000Z"),
      ignored,
      asked("[agent:check]", "2026-12-14T11:00:00.000Z"),
      liked,
      asked("[agent:check]", "2026-12-14T12:00:00.000Z"),
      answered("2026-12-14T12:01:00.000Z", []),
      asked("great, send it to Ana", "2026-12-14T13:00:00.000Z"),
      answered("2026-12-14T13:01:00.000Z", ["Sent."]),
    ];
    const outcomes = ownMessageOutcomes(
      history,
      [
        {
          messageId: liked.id,
          bubbleId: "call_22",
          emoji: "👍",
          at: "2026-12-14T11:05:00.000Z",
        },
      ],
      now,
    );
    expect(outcomes).toEqual([
      { at: ignored.createdAt, text: "The build is red.", emoji: null, answer: null },
      { at: liked.createdAt, text: "The prep doc is ready.", emoji: "👍", answer: "great, send it to Ana" },
    ]);
  });
});

describe("openedApps", () => {
  const opened = (at: string, name: string, status: "done" | "running" = "done") =>
    stored("assistant", at, { parts: [{ ...sentPart(""), name, status } as MessagePart] });

  it("lists the connected apps the agent opened, the one it left the longest first", () => {
    const history = [
      opened("2026-12-11T11:00:00.000Z", "northwind_mail__search"),
      opened("2026-12-12T11:00:00.000Z", "northwind_chat__search"),
      opened("2026-12-13T11:00:00.000Z", "old_app__list"),
      opened("2026-12-14T11:00:00.000Z", "northwind_chat__read"),
      opened("2026-12-14T13:00:00.000Z", "northwind_mail__search", "running"),
      answered("2026-12-14T14:00:00.000Z", ["The review is on Friday."]),
    ];
    expect(openedApps(history, ["Northwind Chat", "Northwind Mail", "Northwind Sheets"])).toEqual([
      { name: "Northwind Mail", openedAt: "2026-12-11T11:00:00.000Z" },
      { name: "Northwind Chat", openedAt: "2026-12-14T11:00:00.000Z" },
    ]);
  });

  it("counts the second connector with the same name, and not another app that starts alike", () => {
    const second = [opened("2026-12-14T11:00:00.000Z", "northwind_a1b2__search")];
    expect(openedApps(second, ["Northwind", "Northwind"])).toHaveLength(1);
    const alike = [opened("2026-12-14T11:00:00.000Z", "northwind_docs__search")];
    expect(openedApps(alike, ["Northwind", "Northwind Docs"]).map((app) => app.name)).toEqual(["Northwind Docs"]);
  });
});
