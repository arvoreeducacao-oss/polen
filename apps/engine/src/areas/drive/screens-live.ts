import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import {
  DriveId,
  ScreensLiveClient,
  ScreensLiveCursor,
  ScreensLiveRead,
  ScreensLiveView,
  screensLiveHeartbeatMs,
  type ScreensAgentActivity,
  type ScreensLiveCursor as Cursor,
  type ScreensLiveView as View,
} from "@polen/shared";
import type { DriveClient } from "./client.ts";
import { failed } from "./reply.ts";
import { personPicture } from "./person-drawing.ts";

const Ok = z.object({ ok: z.literal(true) });

const Move = z.object({
  id: ScreensLiveClient,
  cursor: ScreensLiveCursor.nullable().optional().catch(null),
  view: ScreensLiveView.nullable().optional().catch(null),
  following: ScreensLiveClient.nullable().optional().catch(null),
});

type TabState = { cursor: Cursor | null; view: View | null; following: string | null };

type Tab = {
  file: string;
  client: string;
  state: TabState;
  sentAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  sending: Promise<void>;
};

export type LiveEvent =
  | { name: "snapshot"; data: { people: LivePersonEvent[]; agents: ScreensAgentActivity[] } }
  | { name: "join"; data: { id: string; name: string; login: string; avatar: string | null } }
  | { name: "leave"; data: { id: string } }
  | { name: "cursor"; data: { id: string; cursor: Cursor | null; view: View | null; following: string | null } }
  | { name: "agents"; data: ScreensAgentActivity[] };

type LivePersonEvent = {
  id: string;
  name: string;
  login: string;
  avatar: string | null;
  cursor: Cursor | null;
  view: View | null;
  following: string | null;
};

export class LiveTranslator {
  private readonly me: string;
  private readonly known = new Set<string>();
  private started = false;

  constructor(me: string) {
    this.me = me;
  }

  next(read: ScreensLiveRead): LiveEvent[] {
    const present = new Set(read.present);
    if (!this.started) {
      this.started = true;
      const people = read.people
        .filter((person) => person.client !== this.me && !person.gone && present.has(person.client))
        .map((person) => {
          this.known.add(person.client);
          return {
            id: person.client,
            name: person.name,
            login: person.login ?? person.personId,
            avatar: personPicture({ id: person.personId, picture: person.picture }),
            cursor: person.cursor,
            view: person.view,
            following: person.following,
          };
        });
      return [{ name: "snapshot", data: { people, agents: read.agents ?? [] } }];
    }
    const events: LiveEvent[] = [];
    for (const person of read.people) {
      if (person.client === this.me) continue;
      const here = !person.gone && present.has(person.client);
      if (!here) {
        if (this.known.delete(person.client)) events.push({ name: "leave", data: { id: person.client } });
        continue;
      }
      if (!this.known.has(person.client)) {
        this.known.add(person.client);
        events.push({
          name: "join",
          data: {
            id: person.client,
            name: person.name,
            login: person.login ?? person.personId,
            avatar: personPicture({ id: person.personId, picture: person.picture }),
          },
        });
      }
      events.push({
        name: "cursor",
        data: { id: person.client, cursor: person.cursor, view: person.view, following: person.following },
      });
    }
    for (const client of [...this.known]) {
      if (present.has(client)) continue;
      this.known.delete(client);
      events.push({ name: "leave", data: { id: client } });
    }
    if (read.agents) events.push({ name: "agents", data: read.agents });
    return events;
  }
}

export type ScreensLiveOptions = { sendEveryMs?: number; heartbeatMs?: number; retryMs?: number };

export function screensLiveRoutes(drive: () => DriveClient, options: ScreensLiveOptions = {}): Hono {
  const sendEveryMs = options.sendEveryMs ?? 100;
  const heartbeatMs = options.heartbeatMs ?? screensLiveHeartbeatMs;
  const retryMs = options.retryMs ?? 2_000;
  const tabs = new Map<string, Tab>();
  const app = new Hono();
  const keyOf = (file: string, client: string) => `${file}\u0000${client}`;
  const livePath = (file: string) => `/screens-files/${file}/live`;

  function send(tab: Tab): Promise<void> {
    if (tab.timer) clearTimeout(tab.timer);
    tab.timer = null;
    tab.sentAt = Date.now();
    tab.sending = drive()
      .request("POST", livePath(tab.file), Ok, { client: tab.client, ...tab.state })
      .then(() => undefined);
    return tab.sending;
  }

  function schedule(tab: Tab): void {
    const wait = sendEveryMs - (Date.now() - tab.sentAt);
    if (wait <= 0) {
      void send(tab);
      return;
    }
    tab.timer ??= setTimeout(() => void send(tab), wait);
  }

  const fileOf = (c: Context): string | null => {
    const parsed = DriveId.safeParse(c.req.param("file"));
    return parsed.success ? parsed.data : null;
  };

  app.get("/:file/api/live", async (c) => {
    const file = fileOf(c);
    const client = ScreensLiveClient.safeParse(c.req.query("id"));
    if (!file || !client.success) return c.json({ error: "invalid" }, 400);
    const key = keyOf(file, client.data);
    const tab: Tab = {
      file,
      client: client.data,
      state: { cursor: null, view: null, following: null },
      sentAt: Date.now(),
      timer: null,
      sending: Promise.resolve(),
    };
    const joined = await drive().request("POST", livePath(file), Ok, { client: client.data, ...tab.state });
    if (!joined.ok) return failed(c, joined);
    const previous = tabs.get(key);
    if (previous?.timer) clearTimeout(previous.timer);
    tabs.set(key, tab);
    c.header("x-accel-buffering", "no");
    return streamSSE(c, async (stream) => {
      let open = true;
      stream.onAbort(() => {
        open = false;
      });
      const translator = new LiveTranslator(client.data);
      let after = 0;
      let first = true;
      while (open && tabs.get(key) === tab) {
        const read = await drive().request(
          "GET",
          `${livePath(file)}?after=${after}&wait=${first ? 0 : 1}`,
          ScreensLiveRead,
        );
        if (!open || tabs.get(key) !== tab) break;
        if (!read.ok) {
          if (read.status === 403 || read.status === 404) break;
          await stream.writeSSE({ event: "ping", data: "{}" });
          await stream.sleep(retryMs);
          continue;
        }
        const events = translator.next(read.data);
        for (const event of events) await stream.writeSSE({ event: event.name, data: JSON.stringify(event.data) });
        if (events.length === 0) await stream.writeSSE({ event: "ping", data: "{}" });
        after = read.data.seq;
        first = false;
        if (Date.now() - tab.sentAt >= heartbeatMs) await send(tab);
      }
      if (tabs.get(key) !== tab) return;
      tabs.delete(key);
      if (tab.timer) clearTimeout(tab.timer);
      await tab.sending;
      await drive().request("POST", `${livePath(file)}/leave`, Ok, { client: client.data });
    });
  });

  app.post("/:file/api/live", async (c) => {
    const file = fileOf(c);
    const move = Move.safeParse(await c.req.json().catch(() => null));
    if (!file || !move.success) return c.json({ error: "invalid" }, 400);
    const tab = tabs.get(keyOf(file, move.data.id));
    if (!tab) return c.json({ error: "not_connected" }, 404);
    tab.state = {
      cursor: move.data.cursor ?? null,
      view: move.data.view ?? null,
      following: move.data.following ?? null,
    };
    schedule(tab);
    return c.body(null, 204);
  });

  return app;
}
