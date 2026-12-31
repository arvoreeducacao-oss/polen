import { describe, expect, it } from "vitest";
import type { ScreensLiveRead } from "@polen/shared";
import { DriveClient } from "./client.ts";
import { LiveTranslator, screensLiveRoutes } from "./screens-live.ts";

const file = "file_northwind_01";

const person = (client: string, extra: Partial<ScreensLiveRead["people"][number]> = {}) => ({
  client,
  personId: `person_${client}`,
  name: `Grace ${client}`,
  cursor: { x: 1, y: 2 },
  view: null,
  following: null,
  gone: false,
  ...extra,
});

const agent = {
  handle: "polen",
  session: "conv_0001",
  action: "drawing" as const,
  screen: "cart",
  via: "ada",
  at: "2026-12-02T10:00:00.000Z",
};

describe("LiveTranslator", () => {
  it("turns the Drive's changes into the viewer's events, without the person's own tab", () => {
    const translator = new LiveTranslator("ada-tab-1");
    expect(
      translator.next({
        seq: 4,
        people: [
          person("ada-tab-1"),
          person("grace-tab-1", { login: "grace", picture: "https://lh3.googleusercontent.com/a/grace" }),
        ],
        present: ["ada-tab-1", "grace-tab-1"],
        agents: [agent],
      }),
    ).toEqual([
      {
        name: "snapshot",
        data: {
          people: [
            {
              id: "grace-tab-1",
              name: "Grace grace-tab-1",
              login: "grace",
              avatar: "https://lh3.googleusercontent.com/a/grace",
              cursor: { x: 1, y: 2 },
              view: null,
              following: null,
            },
          ],
          agents: [agent],
        },
      },
    ]);

    expect(
      translator.next({
        seq: 6,
        people: [person("grace-tab-1", { cursor: { x: 5, y: 6 } }), person("lin-tab-1")],
        present: ["ada-tab-1", "grace-tab-1", "lin-tab-1"],
        agents: null,
      }),
    ).toEqual([
      { name: "cursor", data: { id: "grace-tab-1", cursor: { x: 5, y: 6 }, view: null, following: null } },
      {
        name: "join",
        data: {
          id: "lin-tab-1",
          name: "Grace lin-tab-1",
          login: "person_lin-tab-1",
          avatar: "/api/drive/people/person_lin-tab-1/drawing",
        },
      },
      { name: "cursor", data: { id: "lin-tab-1", cursor: { x: 1, y: 2 }, view: null, following: null } },
    ]);

    expect(
      translator.next({
        seq: 7,
        people: [person("lin-tab-1", { gone: true })],
        present: ["ada-tab-1"],
        agents: [],
      }),
    ).toEqual([
      { name: "leave", data: { id: "lin-tab-1" } },
      { name: "leave", data: { id: "grace-tab-1" } },
      { name: "agents", data: [] },
    ]);
  });
});

type Sent = { method: string; path: string; body: unknown };

function bridge(reads: ScreensLiveRead[]) {
  const sent: Sent[] = [];
  let served = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/drive/api", "") + url.search;
    const method = init?.method ?? "GET";
    const raw = init?.body;
    sent.push({ method, path, body: typeof raw === "string" ? JSON.parse(raw) : null });
    if (method === "POST") return Response.json({ ok: true });
    const next = reads[served];
    served += 1;
    if (next) return Response.json(next);
    await new Promise((resolve) => setTimeout(resolve, 20));
    return Response.json({ seq: reads.at(-1)?.seq ?? 0, people: [], present: [], agents: null });
  };
  const client = new DriveClient({
    baseUrl: "https://polen.northwind.example.com",
    sign: () => "signed",
    fetch: fetchImpl,
  });
  const app = screensLiveRoutes(() => client, { sendEveryMs: 40, retryMs: 10 });
  return { app, sent };
}

type Reader = ReadableStreamDefaultReader<Uint8Array>;

async function readEvents(reader: Reader, count: number): Promise<{ event: string; data: unknown }[]> {
  const decoder = new TextDecoder();
  const events: { event: string; data: unknown }[] = [];
  let buffer = "";
  while (events.length < count) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1];
      if (event && data && event !== "ping") events.push({ event, data: JSON.parse(data) });
    }
  }
  return events;
}

describe("the viewer's live channel", () => {
  it("joins the file, streams the others and sends the person's cursor at most every few milliseconds", async () => {
    const { app, sent } = bridge([
      { seq: 3, people: [person("grace-tab-1")], present: ["grace-tab-1"], agents: [] },
      { seq: 5, people: [person("grace-tab-1", { cursor: { x: 9, y: 9 } })], present: ["grace-tab-1"], agents: null },
    ]);
    const stream = await app.request(`/${file}/api/live?id=ada-tab-1&name=Ada`);
    expect(stream.status).toBe(200);
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    const reader = stream.body?.getReader();
    if (!reader) throw new Error("no stream");
    const events = await readEvents(reader, 2);
    expect(events.map((event) => event.event)).toEqual(["snapshot", "cursor"]);
    expect(sent[0]).toEqual({
      method: "POST",
      path: `/screens-files/${file}/live`,
      body: { client: "ada-tab-1", cursor: null, view: null, following: null },
    });
    expect(sent.filter((call) => call.method === "GET").map((call) => call.path)).toEqual(
      expect.arrayContaining([
        `/screens-files/${file}/live?after=0&wait=0`,
        `/screens-files/${file}/live?after=3&wait=1`,
      ]),
    );

    const move = (x: number) =>
      app.request(`/${file}/api/live`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "ada-tab-1", cursor: { x, y: 1, junk: "<b>" }, view: null, following: null }),
      });
    const before = sent.filter((call) => call.method === "POST").length;
    for (const x of [1, 2, 3, 4]) expect((await move(x)).status).toBe(204);
    await new Promise((resolve) => setTimeout(resolve, 120));
    const moves = sent.filter((call) => call.method === "POST").slice(before);
    expect(moves.length).toBeLessThanOrEqual(2);
    expect(moves.at(-1)?.body).toEqual({ client: "ada-tab-1", cursor: { x: 4, y: 1 }, view: null, following: null });

    await reader.cancel();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(sent.at(-1)).toEqual({
      method: "POST",
      path: `/screens-files/${file}/live/leave`,
      body: { client: "ada-tab-1" },
    });
    expect((await move(5)).status).toBe(404);
  });

  it("refuses a bad tab id and a move from a tab that is not connected", async () => {
    const { app } = bridge([]);
    expect((await app.request(`/${file}/api/live?id=no`)).status).toBe(400);
    const lost = await app.request(`/${file}/api/live`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "rita-tab-1", cursor: null }),
    });
    expect(lost.status).toBe(404);
  });

  it("passes on the Drive's refusal when the person cannot open the file", async () => {
    const fetchImpl: typeof fetch = async () => Response.json({ error: "not_found" }, { status: 404 });
    const client = new DriveClient({
      baseUrl: "https://polen.northwind.example.com",
      sign: () => "signed",
      fetch: fetchImpl,
    });
    const app = screensLiveRoutes(() => client);
    const refused = await app.request(`/${file}/api/live?id=rita-tab-1`);
    expect(refused.status).toBe(404);
  });
});
