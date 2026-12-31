import { afterEach, describe, expect, it, vi } from "vitest";
import { appHostHeader, readAppHostHeader, type AppEvent, type InstalledApp } from "@polen/shared";
import { CompanyApps, parseAppEvent, type SessionFetch } from "./company-apps.ts";

const origin = "https://polen.northwind.example";
const desktop = {
  desktop: "northwind-laptop-0001",
  support: { menuBar: "available", globalShortcut: "available", alwaysOnTop: "available" },
} as const;

const queue: InstalledApp = {
  id: "app_queue",
  artifactId: "art_queue",
  name: "Support queue",
  icon: { glyph: "list-checks", color: "#2E6B47" },
  version: 1,
  grants: [],
  asks: [],
  pending: [],
  connectors: [],
  shortcut: null,
  createdAt: "2026-11-29T12:00:00.000Z",
  updatedAt: "2026-11-29T12:00:00.000Z",
};

type Call = { url: string; init: RequestInit };
type Stream = { send: (text: string) => void; end: () => void; aborted: () => boolean };

function eventServer() {
  const calls: Call[] = [];
  const streams: Stream[] = [];
  const answers: (() => Response)[] = [];
  const fetch: SessionFetch = async (url, init) => {
    calls.push({ url, init });
    const next = answers.shift();
    if (next) return next();
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    let aborted = false;
    const body = new ReadableStream<Uint8Array>({
      start: (opened) => {
        controller = opened;
      },
    });
    init.signal?.addEventListener("abort", () => {
      aborted = true;
      controller?.error(new Error("aborted"));
    });
    const encoder = new TextEncoder();
    streams.push({
      send: (text) => controller?.enqueue(encoder.encode(text)),
      end: () => controller?.close(),
      aborted: () => aborted,
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  };
  return { fetch, calls, streams, answers };
}

const running: CompanyApps[] = [];

function follow(fetch: SessionFetch, overrides: { silenceMs?: number } = {}) {
  const events: AppEvent[] = [];
  let connections = 0;
  const apps = new CompanyApps({
    origin,
    desktop,
    fetch,
    onEvent: (event) => events.push(event),
    onConnected: () => {
      connections += 1;
    },
    retry: { firstMs: 5, maxMs: 20 },
    silenceMs: overrides.silenceMs ?? 5_000,
  });
  running.push(apps);
  return { apps, events, connections: () => connections };
}

afterEach(() => {
  for (const apps of running.splice(0)) apps.stop();
});

describe("the installed apps of the person's engine on the company server", () => {
  it("lists them with the window's session and says what this computer can do", async () => {
    const server = eventServer();
    server.answers.push(() => Response.json({ apps: [queue], host: desktop.support }));
    const { apps } = follow(server.fetch);
    expect(await apps.list()).toEqual([queue]);
    const [call] = server.calls;
    expect(call?.url).toBe(`${origin}/api/apps`);
    expect(call?.init).toMatchObject({ credentials: "include", redirect: "error" });
    const headers = new Headers(call?.init.headers);
    expect(headers.get("accept")).toBe("application/json");
    expect(readAppHostHeader(headers.get(appHostHeader))).toEqual(desktop);
  });

  it("fails instead of answering an empty list when the server cannot say, so nothing gets removed", async () => {
    const server = eventServer();
    server.answers.push(() => Response.json({ error: "computer_starting" }, { status: 503 }));
    server.answers.push(() => new Response("<html>Sign in</html>", { headers: { "content-type": "text/html" } }));
    server.answers.push(() => Response.json({ apps: [{ id: "app_queue" }], host: null }));
    const { apps } = follow(server.fetch);
    await expect(apps.list()).rejects.toThrow("503");
    await expect(apps.list()).rejects.toThrow();
    await expect(apps.list()).rejects.toThrow();
  });

  it("connects only while asked to and hands over each app event", async () => {
    const server = eventServer();
    const { apps, events, connections } = follow(server.fetch);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(server.calls).toHaveLength(0);
    apps.setActive(true);
    await vi.waitFor(() => expect(server.streams).toHaveLength(1));
    const [call] = server.calls;
    expect(call?.url).toBe(`${origin}/api/apps/events`);
    expect(new Headers(call?.init.headers).get("accept")).toBe("text/event-stream");
    expect(readAppHostHeader(new Headers(call?.init.headers).get(appHostHeader))).toEqual(desktop);
    const stream = server.streams[0];
    stream?.send("event: ready\ndata: {}\n\n");
    await vi.waitFor(() => expect(connections()).toBe(1));
    stream?.send('data: {"type":"app.menu_bar","appId":"app_queue","title":"3"}\n\n');
    stream?.send("event: ping\ndata: {}\n\n");
    stream?.send('data: {"type":"app.unknown"}\n\ndata: not json\n\n');
    stream?.send('data: {"type":"app.open","appId":"app_queue"}\n\n');
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events).toEqual([
      { type: "app.menu_bar", appId: "app_queue", title: "3" },
      { type: "app.open", appId: "app_queue" },
    ]);
    apps.setActive(false);
    expect(stream?.aborted()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(server.calls).toHaveLength(1);
  });

  it("comes back after the stream ends or the server refuses, and catches up when it does", async () => {
    const server = eventServer();
    server.answers.push(() => Response.json({ error: "signed_out" }, { status: 401 }));
    const { apps, connections } = follow(server.fetch);
    apps.setActive(true);
    await vi.waitFor(() => expect(server.streams).toHaveLength(1));
    server.streams[0]?.send("event: ready\ndata: {}\n\n");
    await vi.waitFor(() => expect(connections()).toBe(1));
    server.streams[0]?.end();
    await vi.waitFor(() => expect(server.streams).toHaveLength(2));
    server.streams[1]?.send("event: ready\ndata: {}\n\n");
    await vi.waitFor(() => expect(connections()).toBe(2));
    expect(server.calls).toHaveLength(3);
  });

  it("drops a connection the server went quiet on and opens a new one", async () => {
    const server = eventServer();
    const { apps } = follow(server.fetch, { silenceMs: 30 });
    apps.setActive(true);
    await vi.waitFor(() => expect(server.streams).toHaveLength(1));
    await vi.waitFor(() => expect(server.streams[0]?.aborted()).toBe(true));
    await vi.waitFor(() => expect(server.streams.length).toBeGreaterThan(1));
  });

  it("reads only well formed app events", () => {
    expect(parseAppEvent('{"type":"apps.changed"}')).toEqual({ type: "apps.changed" });
    expect(parseAppEvent('{"type":"app.notify","appId":"app_queue","title":"New"}')).toBeNull();
    expect(parseAppEvent("{")).toBeNull();
  });
});
