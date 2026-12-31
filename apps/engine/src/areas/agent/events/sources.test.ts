import { describe, expect, it } from "vitest";
import {
  calendarEvents,
  gmailEvents,
  pollSources,
  pullRequestEvents,
  slackEvents,
  slackMessages,
  slackSelfId,
  type WatchConnector,
  type WatchTools,
} from "./sources.ts";

const since = Date.parse("2026-12-10T12:00:00Z");
const later = "2026-12-10T12:05:00Z";
const earlier = "2026-12-10T11:55:00Z";

function thread(id: string, message: Record<string, unknown>) {
  return { id, messages: [{ id: `${id}-m`, threadId: id, ...message }], messageCount: 1 };
}

describe("mail", () => {
  const output = JSON.stringify({
    threads: [
      thread("a", {
        subject: "Contract for 2027",
        sender: "Ana Lima <ana@school.example.org>",
        snippet: "Can you send the signed contract by Friday?",
        date: later,
        viewUrl: "https://mail.google.com/mail/u/0/#inbox/a",
      }),
      thread("b", { subject: "Old", sender: "bob@school.example.org", date: earlier }),
      thread("c", { subject: "Mine", sender: "Iara <iara@northwind.example.com>", date: later }),
      thread("d", { subject: "Sent", sender: "x@school.example.org", date: later, labelIds: ["SENT"] }),
    ],
  });

  it("keeps new mail from other people and skips old, own and sent mail", () => {
    const events = gmailEvents(output, { since, selfEmail: "iara@northwind.example.com" });
    expect(events).toEqual([
      {
        key: "mail:a-m",
        source: "mail",
        kind: "mail",
        title: "Contract for 2027",
        from: "Ana Lima <ana@school.example.org>",
        fromAddress: "ana@school.example.org",
        at: "2026-12-10T12:05:00.000Z",
        url: "https://mail.google.com/mail/u/0/#inbox/a",
        text: "Can you send the signed contract by Friday?",
        ref: "a-m",
      },
    ]);
  });

  it("says whether the mail names the recipient or reached them through a group", () => {
    const mail = (id: string, to: string[], cc: string[] = []) =>
      thread(id, {
        subject: id,
        sender: "ana@school.example.org",
        toRecipients: to,
        ccRecipients: cc,
        date: later,
      });
    const events = gmailEvents(
      JSON.stringify({
        threads: [
          mail("to", ["Iara <IARA@northwind.example.com>"]),
          mail("cc", ["team@northwind.example.com"], ["iara@northwind.example.com"]),
          mail("group", ["security@northwind.example.com"]),
        ],
      }),
      { since, selfEmail: "iara@northwind.example.com" },
    );
    expect(events.map((event) => [event.title, event.audience, event.sentTo])).toEqual([
      ["to", "direct", "Iara <IARA@northwind.example.com>"],
      ["cc", "copy", "team@northwind.example.com, iara@northwind.example.com"],
      ["group", "group", "security@northwind.example.com"],
    ]);
  });

  it("ignores output that is not the expected shape", () => {
    expect(gmailEvents("no threads here", { since, selfEmail: null })).toEqual([]);
    expect(
      gmailEvents(JSON.stringify({ threads: [{ messages: [{ nope: true }] }] }), { since, selfEmail: null }),
    ).toEqual([]);
  });
});

const slackOutput = JSON.stringify({
  results: [
    "### Result 1 of 3",
    "Channel: Group DM (ID: D0NORTH01)",
    "Participants: Caio, Iara",
    "From: Caio Souza (ID: U0CAIO01)",
    "Time: 2026-12-10 09:06",
    `Message_ts: ${Date.parse("2026-12-10T12:06:00Z") / 1000}.000100`,
    "Permalink: [link](https://northwind.slack.com/archives/D0NORTH01/p1)",
    "Text:",
    "> Can you approve the budget today?",
    "> It blocks the launch.",
    "---",
    "### Result 2 of 3",
    "Channel: product (ID: C0PRODUCT1)",
    "From: Iara Melo (ID: U0IARA01)",
    `Message_ts: ${Date.parse("2026-12-10T12:07:00Z") / 1000}.000200`,
    "Text:",
    "> my own message",
    "---",
    "### Result 3 of 3",
    "Channel: product (ID: C0PRODUCT1)",
    "From: Deploy Bot (ID: B0BOT01)  [bot]",
    `Message_ts: ${Date.parse("2026-12-10T12:08:00Z") / 1000}.000300`,
    "Permalink: [link](https://northwind.slack.com/archives/C0PRODUCT1/p3)",
    "Text:",
    "> <@U0IARA01> the release failed",
    "---",
  ].join("\n"),
});

describe("chat", () => {
  it("reads the markdown results of the Slack search", () => {
    const messages = slackMessages(slackOutput);
    expect(messages).toHaveLength(3);
    expect(messages[0]).toMatchObject({
      channelId: "D0NORTH01",
      channel: "Group DM",
      fromId: "U0CAIO01",
      from: "Caio Souza",
      bot: false,
      url: "https://northwind.slack.com/archives/D0NORTH01/p1",
      text: "Can you approve the budget today?\nIt blocks the launch.",
    });
    expect(messages[2]?.bot).toBe(true);
  });

  it("groups messages by conversation, skips the person's own and tells direct from mentions", () => {
    const events = slackEvents(slackMessages(slackOutput), { since }, "U0IARA01");
    expect(events.map((event) => [event.kind, event.title, event.text])).toEqual([
      ["direct", "Caio Souza", "Caio Souza: Can you approve the budget today?\nIt blocks the launch."],
      ["mention", "product", "Deploy Bot (bot): <@U0IARA01> the release failed"],
    ]);
    expect(events[0]?.key).toMatch(/^chat:D0NORTH01:/);
  });

  it("finds the person's own Slack id in the tool descriptions", () => {
    const connector: WatchConnector = {
      id: "slack",
      url: "https://mcp.slack.com/mcp",
      tools: [
        { name: "slack_search_public_and_private", description: "Current logged in user's user_id is U0IARA01." },
      ],
    };
    expect(slackSelfId(connector)).toBe("U0IARA01");
    expect(slackSelfId({ ...connector, tools: [] })).toBeNull();
  });
});

describe("calendar", () => {
  const item = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    summary: `Meeting ${id}`,
    organizer: { email: "caio@northwind.example.com" },
    start: { dateTime: "2026-12-11T14:00:00-03:00" },
    updated: earlier,
    status: "confirmed",
    attendees: [{ email: "iara@northwind.example.com", self: true, responseStatus: "needsAction" }],
    ...extra,
  });

  it("on the first read only reports what changed after the start, and keeps a snapshot", () => {
    const output = JSON.stringify({ events: [item("a"), item("b", { updated: later })] });
    const read = calendarEvents(output, { since, calendar: null });
    expect(read.events.map((event) => [event.title, event.kind])).toEqual([["Meeting b", "invite"]]);
    expect(Object.keys(read.calendar)).toEqual(["a", "b"]);
  });

  it("reports a new time but not a reply from someone else or a meeting that only entered the window", () => {
    const first = calendarEvents(JSON.stringify({ events: [item("a"), item("b")] }), { since, calendar: null });
    const output = JSON.stringify({
      events: [
        item("a", { start: { dateTime: "2026-12-11T16:00:00-03:00" }, updated: later }),
        item("b", { updated: later }),
        item("c"),
      ],
    });
    const second = calendarEvents(output, { since, calendar: first.calendar });
    expect(second.events.map((event) => [event.title, event.kind])).toEqual([["Meeting a", "changed"]]);
  });

  it("skips meetings the person organizes and names cancellations", () => {
    const first = calendarEvents(JSON.stringify({ events: [item("a"), item("b")] }), { since, calendar: null });
    const output = JSON.stringify({
      events: [item("a", { status: "cancelled" }), item("b", { organizer: { self: true }, status: "cancelled" })],
    });
    const second = calendarEvents(output, { since, calendar: first.calendar });
    expect(second.events.map((event) => [event.title, event.kind])).toEqual([["Meeting a", "cancelled"]]);
  });
});

describe("code", () => {
  const output = JSON.stringify({
    items: [
      {
        number: 12,
        title: "Add invoices",
        html_url: "https://github.com/northwind/app/pull/12",
        updated_at: later,
        repository_url: "https://api.github.com/repos/northwind/app",
        user: { login: "caio" },
      },
      {
        number: 9,
        title: "Old",
        html_url: "https://github.com/northwind/app/pull/9",
        updated_at: earlier,
        repository_url: "https://api.github.com/repos/northwind/app",
      },
    ],
  });

  it("keeps only pull requests updated since the last look", () => {
    expect(pullRequestEvents(output, "review", { since }).map((event) => [event.key, event.title])).toEqual([
      ["code:review:https://github.com/northwind/app/pull/12", "northwind/app#12 Add invoices"],
    ]);
  });
});

describe("reading the sources", () => {
  const connectors: WatchConnector[] = [
    {
      id: "gmail",
      url: "https://gmailmcp.googleapis.com/mcp/v1",
      tools: [{ name: "search_threads", description: "" }],
    },
    {
      id: "slack",
      url: "https://mcp.slack.com/mcp",
      tools: [{ name: "slack_search_public_and_private", description: "user_id is U0IARA01" }],
    },
    { id: "other", url: "https://example.com/mcp", tools: [{ name: "search_threads", description: "" }] },
  ];

  it("uses only matching connectors whose read tool is allowed, and marks failures", async () => {
    const calls: string[] = [];
    const tools: WatchTools = {
      connectors: async () => connectors,
      usable: async (id) => id !== "slack",
      call: async (id, tool) => {
        calls.push(`${id}:${tool}`);
        return { output: "boom", isError: true };
      },
    };
    const runs = await pollSources(tools, {
      since,
      now: since + 60_000,
      selfEmail: null,
      calendar: null,
      signal: AbortSignal.timeout(5_000),
    });
    expect(calls).toEqual(["gmail:search_threads"]);
    expect(runs).toEqual([{ source: "mail", events: [], failed: true }]);
  });
});
