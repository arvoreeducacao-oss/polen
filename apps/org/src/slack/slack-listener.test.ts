import { afterEach, describe, expect, it } from "vitest";
import type { Database } from "@polen/service";
import { openMigratedDatabase } from "@polen/service/testing";
import { migrateOrg } from "../migrations.ts";
import { enqueueSlackEvent, incomingFrom, pruneSlackEvents } from "./events.ts";
import { SlackListenerLease } from "./lease.ts";
import { SlackListener, type SlackListenerApp } from "./listener.ts";
import { SlackSocketClient, socketAddressAllowed, type SocketHandlers, type SocketOpener } from "./socket-mode.ts";

const databases: Database[] = [];
const listeners: SlackListener[] = [];

afterEach(async () => {
  for (const listener of listeners.splice(0)) await listener.stop();
  for (const database of databases.splice(0)) await database.close();
});

const app: SlackListenerApp = { appToken: "xapp-1-northwind", teamId: "T0NORTH", botUserId: "U0BOT" };
const socketUrl = "wss://wss-primary.slack.com/link/?ticket=northwind";

function mention(event: Record<string, unknown> = {}, payload: Record<string, unknown> = {}) {
  return {
    team_id: "T0NORTH",
    event_id: "Ev0001",
    event: {
      type: "app_mention",
      user: "U0ADA",
      text: "<@U0BOT> what did Northwind sell this week?",
      ts: "1700000000.000100",
      channel: "C0SALES",
      ...event,
    },
    ...payload,
  };
}

function direct(event: Record<string, unknown> = {}) {
  return {
    team_id: "T0NORTH",
    event_id: "Ev0002",
    event: {
      type: "message",
      channel_type: "im",
      user: "U0ADA",
      text: "Summarize my week",
      ts: "1700000000.000200",
      channel: "D0ADA",
      ...event,
    },
  };
}

async function database() {
  const created = await openMigratedDatabase("org", migrateOrg);
  databases.push(created);
  return created;
}

async function settle(check: () => boolean | Promise<boolean>) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("timed out");
}

type FakeSocket = { url: string; handlers: SocketHandlers; sent: string[]; closed: boolean };

function fakeSlack(options: { refuse?: string } = {}) {
  const sockets: FakeSocket[] = [];
  const opens: { authorization: string | null; url: string }[] = [];
  const open: SocketOpener = (url, handlers) => {
    const socket: FakeSocket = { url, handlers, sent: [], closed: false };
    sockets.push(socket);
    return {
      send: (text) => socket.sent.push(text),
      close: () => {
        socket.closed = true;
      },
    };
  };
  const fetchFn: typeof fetch = async (input, init) => {
    opens.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") });
    if (options.refuse) return Response.json({ ok: false, error: options.refuse });
    return Response.json({ ok: true, url: socketUrl });
  };
  const pending: (() => void)[] = [];
  const schedule = (work: () => void) => {
    pending.push(work);
    return () => {
      const index = pending.indexOf(work);
      if (index >= 0) pending.splice(index, 1);
    };
  };
  const deliver = (socket: FakeSocket, frame: unknown) => socket.handlers.onMessage(JSON.stringify(frame));
  return { sockets, opens, open, fetch: fetchFn, schedule, pending, deliver };
}

async function queued(sql: Database) {
  return (
    await sql.query<{
      id: string;
      kind: string;
      channel_id: string;
      user_id: string;
      text: string;
      thread_ts: string | null;
    }>("SELECT id, kind, channel_id, user_id, text, thread_ts FROM org_slack_events ORDER BY id")
  ).rows;
}

describe("Slack events", () => {
  it("keeps mentions and direct messages from people of the company's workspace", () => {
    expect(incomingFrom(mention({ thread_ts: "1699999999.000100" }), app)).toEqual({
      eventId: "Ev0001",
      teamId: "T0NORTH",
      kind: "mention",
      channelId: "C0SALES",
      userId: "U0ADA",
      userTeamId: null,
      messageTs: "1700000000.000100",
      threadTs: "1699999999.000100",
      text: "<@U0BOT> what did Northwind sell this week?",
    });
    expect(incomingFrom(direct({ user_team: "T0NORTH" }), app)).toMatchObject({
      kind: "direct",
      channelId: "D0ADA",
      userTeamId: "T0NORTH",
    });
  });

  it("drops bots, itself, edits, other workspaces, channel chatter and anything malformed", () => {
    for (const payload of [
      mention({ bot_id: "B0OTHER" }),
      mention({ user: "U0BOT" }),
      mention({ user: undefined }),
      mention({ subtype: "message_changed" }),
      mention({ text: "   " }),
      mention({}, { team_id: "T0OTHER" }),
      direct({ channel_type: "channel" }),
      direct({ type: "reaction_added" }),
      mention({ channel: "../C0SALES" }),
      mention({ ts: "now" }),
      mention({}, { event_id: "Ev 1; DROP" }),
      { team_id: "T0NORTH" },
      "text",
      null,
    ]) {
      expect(incomingFrom(payload, app)).toBeNull();
    }
  });

  it("queues each message once, even when Slack sends it again or as two events", async () => {
    const sql = await database();
    const first = incomingFrom(mention(), app);
    if (!first) throw new Error("expected an event");
    expect(await enqueueSlackEvent(sql, first)).toBe(true);
    expect(await enqueueSlackEvent(sql, first)).toBe(false);
    expect(await enqueueSlackEvent(sql, { ...first, eventId: "Ev0009" })).toBe(false);
    expect(await queued(sql)).toHaveLength(1);
  });

  it("forgets messages after a week", async () => {
    const sql = await database();
    const incoming = incomingFrom(mention(), app);
    if (!incoming) throw new Error("expected an event");
    await enqueueSlackEvent(sql, incoming);
    await pruneSlackEvents(sql, new Date(Date.now() + 6 * 24 * 60 * 60_000));
    expect(await queued(sql)).toHaveLength(1);
    await pruneSlackEvents(sql, new Date(Date.now() + 8 * 24 * 60 * 60_000));
    expect(await queued(sql)).toHaveLength(0);
  });
});

describe("the listener lease", () => {
  it("lets one replica hold the connection and another take over when it lapses", async () => {
    const sql = await database();
    const first = new SlackListenerLease(sql, "replica-a");
    const second = new SlackListenerLease(sql, "replica-b");
    expect(await first.hold()).toBe(true);
    expect(await second.hold()).toBe(false);
    expect(await first.hold()).toBe(true);
    await sql.query("UPDATE org_slack_listener SET expires_at = now() - interval '1 second'");
    expect(await second.hold()).toBe(true);
    expect(await first.hold()).toBe(false);
    await first.release();
    expect(await second.hold()).toBe(true);
    await second.release();
    expect(await first.hold()).toBe(true);
  });
});

describe("the Socket Mode connection", () => {
  it("opens only Slack's own secure addresses", () => {
    expect(socketAddressAllowed(socketUrl)).toBe(true);
    for (const address of [
      "ws://wss-primary.slack.com/link",
      "wss://slack.com.evil.example/link",
      "wss://user:pass@wss-primary.slack.com/link",
      "https://wss-primary.slack.com/link",
      "not a url",
    ]) {
      expect(socketAddressAllowed(address)).toBe(false);
    }
  });

  it("acknowledges an event only after it is handled", async () => {
    const slack = fakeSlack();
    const handled: unknown[] = [];
    let fail = false;
    const client = new SlackSocketClient({
      appToken: app.appToken,
      onEvent: async (payload) => {
        if (fail) throw new Error("database down");
        handled.push(payload);
      },
      open: slack.open,
      fetch: slack.fetch,
      schedule: slack.schedule,
      log: () => undefined,
    });
    client.start();
    await settle(() => slack.sockets.length === 1);
    expect(slack.opens[0]).toEqual({
      url: "https://slack.com/api/apps.connections.open",
      authorization: "Bearer xapp-1-northwind",
    });
    const socket = slack.sockets[0]!;
    slack.deliver(socket, { type: "hello" });
    slack.deliver(socket, { type: "events_api", envelope_id: "env-1", payload: mention() });
    await settle(() => socket.sent.length === 1);
    expect(JSON.parse(socket.sent[0]!)).toEqual({ envelope_id: "env-1" });
    expect(handled).toEqual([mention()]);
    fail = true;
    slack.deliver(socket, { type: "events_api", envelope_id: "env-2", payload: mention() });
    slack.deliver(socket, { type: "slash_commands", envelope_id: "env-3", payload: {} });
    await settle(() => socket.sent.length === 2);
    expect(JSON.parse(socket.sent[1]!)).toEqual({ envelope_id: "env-3" });
    slack.deliver(socket, "{not json");
    socket.handlers.onMessage("{not json");
    client.stop();
  });

  it("acknowledges a button click at once and hands it over", async () => {
    const slack = fakeSlack();
    const clicks: unknown[] = [];
    const client = new SlackSocketClient({
      appToken: app.appToken,
      onEvent: async () => undefined,
      onInteractive: (payload) => clicks.push(payload),
      open: slack.open,
      fetch: slack.fetch,
      schedule: slack.schedule,
      log: () => undefined,
    });
    client.start();
    await settle(() => slack.sockets.length === 1);
    const socket = slack.sockets[0]!;
    slack.deliver(socket, { type: "interactive", envelope_id: "env-1", payload: { type: "block_actions" } });
    await settle(() => socket.sent.length === 1);
    expect(JSON.parse(socket.sent[0]!)).toEqual({ envelope_id: "env-1" });
    expect(clicks).toEqual([{ type: "block_actions" }]);
    client.stop();
  });

  it("reconnects when Slack asks or the socket drops, and stops when Socket Mode is off", async () => {
    const slack = fakeSlack();
    const lines: string[] = [];
    const client = new SlackSocketClient({
      appToken: app.appToken,
      onEvent: async () => undefined,
      open: slack.open,
      fetch: slack.fetch,
      schedule: slack.schedule,
      log: (line) => lines.push(line),
    });
    client.start();
    await settle(() => slack.sockets.length === 1);
    slack.deliver(slack.sockets[0]!, { type: "disconnect", reason: "refresh_requested" });
    await settle(() => slack.sockets.length === 2);
    expect(slack.sockets[0]!.closed).toBe(true);
    slack.sockets[0]!.handlers.onClose();
    expect(slack.pending).toHaveLength(0);
    slack.sockets[1]!.handlers.onClose();
    expect(slack.pending).toHaveLength(1);
    slack.pending.shift()!();
    await settle(() => slack.sockets.length === 3);
    slack.deliver(slack.sockets[2]!, { type: "disconnect", reason: "link_disabled" });
    await settle(() => slack.sockets[2]!.closed);
    expect(client.connected()).toBe(false);
    expect(lines).toEqual(["polen-org: Slack turned Socket Mode off for this app"]);
  });

  it("retries a refused token later and never logs it", async () => {
    const slack = fakeSlack({ refuse: "invalid_auth" });
    const lines: string[] = [];
    const client = new SlackSocketClient({
      appToken: app.appToken,
      onEvent: async () => undefined,
      open: slack.open,
      fetch: slack.fetch,
      schedule: slack.schedule,
      log: (line) => lines.push(line),
    });
    client.start();
    await settle(() => slack.pending.length === 1);
    expect(slack.sockets).toHaveLength(0);
    expect(lines).toEqual(["polen-org: the Slack connection did not open (invalid_auth)"]);
    expect(lines.join("\n")).not.toContain("xapp-");
    client.stop();
    expect(slack.pending).toHaveLength(0);
  });
});

describe("the Slack listener", () => {
  async function listener(
    sql: Database,
    holder: string,
    slack: ReturnType<typeof fakeSlack>,
    current: () => SlackListenerApp | null,
  ) {
    let queuedCount = 0;
    const created = new SlackListener({
      sql,
      lease: new SlackListenerLease(sql, holder),
      app: async () => current(),
      onQueued: () => {
        queuedCount += 1;
      },
      open: slack.open,
      fetch: slack.fetch,
      schedule: slack.schedule,
      log: () => undefined,
    });
    listeners.push(created);
    return { listener: created, queuedCount: () => queuedCount };
  }

  it("connects one replica, queues what people ask and acknowledges everything", async () => {
    const sql = await database();
    const slack = fakeSlack();
    const { listener: first, queuedCount } = await listener(sql, "replica-a", slack, () => app);
    const { listener: second } = await listener(sql, "replica-b", slack, () => app);
    await first.tick();
    await second.tick();
    await settle(() => slack.sockets.length === 1);
    await first.tick();
    expect(slack.sockets).toHaveLength(1);
    const socket = slack.sockets[0]!;
    slack.deliver(socket, { type: "events_api", envelope_id: "env-1", payload: mention() });
    slack.deliver(socket, { type: "events_api", envelope_id: "env-2", payload: mention() });
    slack.deliver(socket, { type: "events_api", envelope_id: "env-3", payload: mention({}, { team_id: "T0OTHER" }) });
    slack.deliver(socket, { type: "events_api", envelope_id: "env-4", payload: direct() });
    await settle(() => socket.sent.length === 4);
    expect((await queued(sql)).map((row) => [row.id, row.kind, row.channel_id])).toEqual([
      ["Ev0001", "mention", "C0SALES"],
      ["Ev0002", "direct", "D0ADA"],
    ]);
    expect(queuedCount()).toBe(2);
  });

  it("hands the connection over when the lease lapses, and lets go when the app is removed", async () => {
    const sql = await database();
    const slack = fakeSlack();
    let current: SlackListenerApp | null = app;
    const { listener: first } = await listener(sql, "replica-a", slack, () => current);
    const { listener: second } = await listener(sql, "replica-b", slack, () => current);
    await first.tick();
    await settle(() => slack.sockets.length === 1);
    await sql.query("UPDATE org_slack_listener SET expires_at = now() - interval '1 second'");
    await second.tick();
    await settle(() => slack.sockets.length === 2);
    await first.tick();
    expect(slack.sockets[0]!.closed).toBe(true);
    current = { ...app, appToken: "xapp-1-rotated" };
    await second.tick();
    await settle(() => slack.sockets.length === 3);
    expect(slack.sockets[1]!.closed).toBe(true);
    expect(slack.opens.at(-1)?.authorization).toBe("Bearer xapp-1-rotated");
    current = null;
    await second.tick();
    expect(slack.sockets[2]!.closed).toBe(true);
    expect((await sql.query("SELECT holder FROM org_slack_listener")).rows).toEqual([]);
  });

  it("stays off without a Slack app", async () => {
    const sql = await database();
    const slack = fakeSlack();
    const { listener: only } = await listener(sql, "replica-a", slack, () => null);
    await only.tick();
    expect(slack.opens).toHaveLength(0);
    expect(only.listening()).toBe(false);
  });
});
