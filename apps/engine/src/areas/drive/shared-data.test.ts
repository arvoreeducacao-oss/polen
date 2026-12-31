import { afterEach, describe, expect, it } from "vitest";
import { maxSharedDataValueBytes } from "@polen/shared";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { DriveClient } from "./client.ts";
import { DriveLinks } from "./links.ts";
import { driveRoutes } from "./routes.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const entry = {
  key: "ticket:1042",
  size: 47,
  updatedAt: "2026-11-25T12:00:00.000Z",
  updatedBy: { id: "person_lin_0001", name: "Lin Park" },
};
const ticket = { title: "Invoice PDF is blank", status: "open" };

type Seen = { method: string; path: string; body: string; signed: boolean };

async function setup(options: { drift?: boolean; joined?: boolean } = {}) {
  current = await testEngine();
  const seen: Seen[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : "";
    const signed = new Headers(init?.headers).get("x-moss-device") === "signed";
    seen.push({ method, path: `${url.pathname}${url.search}`, body, signed });
    const base = "/drive/api/items/item_queue_0001/shared-data";
    if (url.pathname === base && method === "GET") return Response.json({ keys: [entry], bytes: 47 });
    if (url.pathname === `${base}/ticket%3A1042` && method === "GET") {
      return Response.json({ entry: options.drift ? { ...entry, size: "big" } : { ...entry, value: ticket } });
    }
    if (url.pathname === `${base}/ticket%3A1042` && method === "PUT") return Response.json(entry);
    if (url.pathname === `${base}/ticket%3A1042` && method === "DELETE") return Response.json({ removed: true });
    if (url.pathname === `${base}/ticket%3A9999` && method === "PUT") {
      return Response.json({ error: "storage_full" }, { status: 413 });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  }) as typeof fetch;
  const client =
    options.joined === false
      ? new DriveClient({ endpoint: () => null, fetch: fetchImpl })
      : new DriveClient({ baseUrl: "http://drive.internal:8090", sign: () => "signed", fetch: fetchImpl });
  const links = new DriveLinks(current.engine.database.db);
  await links.put({
    kind: "artifact",
    localId: "art_queue_01",
    itemId: "item_queue_0001",
    version: 3,
    savedAt: "2026-11-25T12:00:00.000Z",
    includeAttachments: true,
    syncError: null,
    localVersion: "3",
  });
  return { routes: driveRoutes(client, { links, saver: null }), seen };
}

const put = (value: unknown) => ({
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ value }),
});

describe("the shared data of an artifact, through the engine", () => {
  it("reads, writes, removes and lists keys of a Drive artifact, signed for the person", async () => {
    const { routes, seen } = await setup();
    const read = await routes.request("/items/item_queue_0001/shared-data/ticket:1042");
    expect(await read.json()).toEqual({ entry: { ...entry, value: ticket } });
    const written = await routes.request("/items/item_queue_0001/shared-data/ticket:1042", put(ticket));
    expect(await written.json()).toEqual(entry);
    const removed = await routes.request("/items/item_queue_0001/shared-data/ticket:1042", { method: "DELETE" });
    expect(await removed.json()).toEqual({ removed: true });
    const listed = await routes.request("/items/item_queue_0001/shared-data?prefix=ticket:");
    expect(await listed.json()).toEqual({ keys: [entry], bytes: 47 });

    expect(seen).toEqual([
      { method: "GET", path: "/drive/api/items/item_queue_0001/shared-data/ticket%3A1042", body: "", signed: true },
      {
        method: "PUT",
        path: "/drive/api/items/item_queue_0001/shared-data/ticket%3A1042",
        body: JSON.stringify({ value: ticket }),
        signed: true,
      },
      { method: "DELETE", path: "/drive/api/items/item_queue_0001/shared-data/ticket%3A1042", body: "", signed: true },
      { method: "GET", path: "/drive/api/items/item_queue_0001/shared-data?prefix=ticket%3A", body: "", signed: true },
    ]);
  });

  it("finds the Drive item of a local artifact saved to the Drive", async () => {
    const { routes, seen } = await setup();
    const read = await routes.request("/artifacts/art_queue_01/shared-data/ticket:1042");
    expect(await read.json()).toEqual({ entry: { ...entry, value: ticket } });
    expect((await routes.request("/artifacts/art_queue_01/shared-data/ticket:1042", put(1))).status).toBe(200);
    expect(seen.map((call) => call.path)).toEqual([
      "/drive/api/items/item_queue_0001/shared-data/ticket%3A1042",
      "/drive/api/items/item_queue_0001/shared-data/ticket%3A1042",
    ]);
  });

  it("answers not_in_drive for a local artifact that was never saved to the Drive", async () => {
    const { routes, seen } = await setup();
    for (const init of [{}, put(1), { method: "DELETE" }]) {
      const response = await routes.request("/artifacts/art_draft_02/shared-data/ticket:1", init);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "not_in_drive" });
    }
    expect((await routes.request("/artifacts/art_draft_02/shared-data")).status).toBe(409);
    expect(seen).toEqual([]);
  });

  it("checks the key and the size of the value before calling the Drive", async () => {
    const { routes, seen } = await setup();
    expect((await routes.request(`/items/item_queue_0001/shared-data/${"k".repeat(129)}`)).status).toBe(400);
    expect((await routes.request("/items/item_queue_0001/shared-data/a%20b", put(1))).status).toBe(400);
    expect((await routes.request("/items/item_queue_0001/shared-data?prefix=a%20b")).status).toBe(400);
    expect((await routes.request("/items/not%20an%20id/shared-data/ticket:1")).status).toBe(404);
    const big = await routes.request(
      "/items/item_queue_0001/shared-data/ticket:1042",
      put("x".repeat(maxSharedDataValueBytes)),
    );
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: "value_too_large" });
    expect(seen).toEqual([]);
  });

  it("passes the Drive's refusals through and rejects an answer of the wrong shape", async () => {
    const { routes } = await setup({ drift: true });
    const full = await routes.request("/items/item_queue_0001/shared-data/ticket:9999", put(1));
    expect(full.status).toBe(413);
    expect(await full.json()).toEqual({ error: "storage_full" });
    const hidden = await routes.request("/items/item_other_0001/shared-data/ticket:1");
    expect(hidden.status).toBe(404);
    const drifted = await routes.request("/items/item_queue_0001/shared-data/ticket:1042");
    expect(drifted.status).toBe(502);
    expect(await drifted.json()).toEqual({ error: "invalid" });
  });

  it("fails cleanly without a company Drive, and on a desktop that has not joined one", async () => {
    current = await testEngine();
    const local = driveRoutes(null, { links: new DriveLinks(current.engine.database.db), saver: null });
    for (const path of ["/items/item_queue_0001/shared-data/ticket:1", "/artifacts/art_queue_01/shared-data"]) {
      const response = await local.request(path);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "not_connected" });
    }
    current.close();

    const { routes, seen } = await setup({ joined: false });
    const response = await routes.request("/items/item_queue_0001/shared-data/ticket:1042");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "signed_out" });
    expect(seen).toEqual([]);
  });
});
