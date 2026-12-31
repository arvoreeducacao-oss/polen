import { afterEach, describe, expect, it } from "vitest";
import { DriveShortcutList, maxDrivePins, type DriveShortcut } from "@polen/shared";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { DriveClient } from "./client.ts";
import { DriveLinks } from "./links.ts";
import { driveRoutes } from "./routes.ts";
import { DriveShortcuts, carryOverRetryMs } from "./shortcuts.ts";
import { driveOpens, drivePins } from "./schema.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const shortcut = (itemId: string, title: string, extra: Partial<DriveShortcut> = {}): DriveShortcut => ({
  itemId,
  title,
  kind: "artifact",
  artifactKind: "html",
  parentId: null,
  parentTitle: null,
  owner: true,
  company: false,
  made: false,
  ...extra,
});

const catalog = new Map<string, DriveShortcut>([
  ["item_queue_0001", shortcut("item_queue_0001", "Request queue", { made: true })],
  ["item_sales_0001", shortcut("item_sales_0001", "Weekly sales board", { parentId: "folder_sales_01" })],
  ["item_notes_0001", shortcut("item_notes_0001", "One-on-one notes", { kind: "page", artifactKind: null })],
]);

type Sent = { method: string; path: string; body: unknown };

async function setup() {
  current = await testEngine();
  const sent: Sent[] = [];
  const state = {
    reachable: true,
    pins: new Map<string, string>(),
    opens: [] as { itemId: string; openedAt: string }[],
    gone: new Set<string>(),
    pinLimit: maxDrivePins,
  };
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      if (!state.reachable) throw new Error("offline");
      const path = new URL(String(input)).pathname.replace("/drive/api", "");
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null;
      sent.push({ method, path, body });
      const id = decodeURIComponent(path.split("/")[3] ?? "");
      const found = catalog.get(id);
      if (method === "GET" && path === "/shortcuts") {
        const pins = [...state.pins].flatMap(([itemId, pinnedAt]) => {
          const entry = catalog.get(itemId);
          return entry ? [{ ...entry, pinnedAt }] : [];
        });
        const recent = state.opens.flatMap((open) => {
          const entry = catalog.get(open.itemId);
          return entry ? [{ ...entry, openedAt: open.openedAt, opens: 1 }] : [];
        });
        return Response.json({ pins, recent, frequent: [] });
      }
      if (method === "PUT" && path.startsWith("/shortcuts/pins/")) {
        if (!found || state.gone.has(id)) return Response.json({ error: "not_found" }, { status: 404 });
        if (!state.pins.has(id) && state.pins.size >= state.pinLimit) {
          return Response.json({ error: "storage_full" }, { status: 413 });
        }
        const pinnedAt = state.pins.get(id) ?? "2026-12-16T12:00:00.000Z";
        state.pins.set(id, pinnedAt);
        return Response.json({ ...found, pinnedAt });
      }
      if (method === "DELETE" && path.startsWith("/shortcuts/pins/")) {
        if (!state.pins.delete(id)) return Response.json({ error: "not_found" }, { status: 404 });
        return Response.json({ removed: true });
      }
      if (method === "POST" && path.startsWith("/shortcuts/opens/")) {
        if (!found || state.gone.has(id)) return Response.json({ error: "not_found" }, { status: 404 });
        state.opens.push({ itemId: id, openedAt: "2026-12-16T12:00:00.000Z" });
        return Response.json(found);
      }
      if (method === "POST" && path === "/shortcuts/opens") {
        const opens = (body as { opens: { itemId: string; openedAt: string }[] }).opens;
        const readable = opens.filter((open) => catalog.has(open.itemId));
        state.opens.push(...readable);
        return Response.json({ imported: readable.length });
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch,
  });
  let clock = new Date("2026-12-16T12:00:00.000Z");
  const db = current.engine.database.db;
  const shortcuts = new DriveShortcuts({ db, client, now: () => clock });
  const routes = driveRoutes(client, { links: new DriveLinks(db), saver: null, shortcuts });
  const list = async () => DriveShortcutList.parse(await (await routes.request("/shortcuts")).json());
  const later = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  };
  return { routes, shortcuts, state, sent, list, later, db };
}

describe("Drive shortcuts through the Drive", () => {
  it("record openings in the Drive and answer with what the Drive describes", async () => {
    const { routes, state, sent } = await setup();
    const response = await routes.request("/shortcuts/opens/item_queue_0001", { method: "POST" });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ itemId: "item_queue_0001", title: "Request queue", made: true });
    expect(state.opens).toHaveLength(1);
    expect(sent.at(-1)).toMatchObject({ method: "POST", path: "/shortcuts/opens/item_queue_0001" });
  });

  it("pin, list and unpin through the same JSON the web already reads", async () => {
    const { routes, list, state } = await setup();
    const pinned = await routes.request("/shortcuts/pins/item_queue_0001", { method: "PUT" });
    expect(pinned.status).toBe(201);
    expect(await pinned.json()).toMatchObject({ itemId: "item_queue_0001", pinnedAt: "2026-12-16T12:00:00.000Z" });
    await routes.request("/shortcuts/pins/item_notes_0001", { method: "PUT" });
    expect((await list()).pins.map((entry) => entry.itemId)).toEqual(["item_queue_0001", "item_notes_0001"]);

    expect((await routes.request("/shortcuts/pins/item_queue_0001", { method: "DELETE" })).status).toBe(204);
    expect((await routes.request("/shortcuts/pins/item_queue_0001", { method: "DELETE" })).status).toBe(404);
    expect([...state.pins.keys()]).toEqual(["item_notes_0001"]);
  });

  it("pass on an item the person cannot open and a full pin list with the existing error shapes", async () => {
    const { routes, state } = await setup();
    state.gone.add("item_sales_0001");
    const missing = await routes.request("/shortcuts/opens/item_sales_0001", { method: "POST" });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
    expect((await routes.request("/shortcuts/pins/item_never_seen", { method: "PUT" })).status).toBe(404);

    state.pinLimit = 1;
    await routes.request("/shortcuts/pins/item_queue_0001", { method: "PUT" });
    const full = await routes.request("/shortcuts/pins/item_notes_0001", { method: "PUT" });
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: "too_many" });
  });

  it("answer an empty list, and fail writes without crashing, when the Drive cannot be reached", async () => {
    const { routes, state, list } = await setup();
    state.reachable = false;
    expect(await list()).toEqual({ pins: [], recent: [], frequent: [] });
    const opened = await routes.request("/shortcuts/opens/item_queue_0001", { method: "POST" });
    expect(opened.status).toBe(503);
    expect(await opened.json()).toEqual({ error: "unreachable" });
    expect((await routes.request("/shortcuts/pins/item_queue_0001", { method: "PUT" })).status).toBe(503);
    expect((await routes.request("/shortcuts/pins/item_queue_0001", { method: "DELETE" })).status).toBe(503);
  });

  it("answer an empty list when the Drive is not connected", async () => {
    current = await testEngine();
    const routes = driveRoutes(null, { links: new DriveLinks(current.engine.database.db), saver: null });
    expect(await (await routes.request("/shortcuts")).json()).toEqual({ pins: [], recent: [], frequent: [] });
  });
});

describe("Drive shortcuts kept on this computer before they moved to the Drive", () => {
  const seed = async (db: Awaited<ReturnType<typeof setup>>["db"]) => {
    await db.insert(drivePins).values([
      { itemId: "item_notes_0001", item: "{}", pinnedAt: "2026-12-10T10:00:00.000Z" },
      { itemId: "item_queue_0001", item: "{}", pinnedAt: "2026-12-09T10:00:00.000Z" },
      { itemId: "item_gone_00001", item: "{}", pinnedAt: "2026-12-11T10:00:00.000Z" },
      { itemId: "bad id", item: "{}", pinnedAt: "2026-12-12T10:00:00.000Z" },
    ]);
    await db.insert(driveOpens).values([
      { itemId: "item_queue_0001", item: "{}", openedAt: "2026-12-12T09:00:00.000Z" },
      { itemId: "item_sales_0001", item: "{}", openedAt: "2026-11-30T09:00:00.000Z" },
      { itemId: "item_queue_0001", item: "{}", openedAt: "2026-12-14T09:00:00.000Z" },
      { itemId: "bad id", item: "{}", openedAt: "2026-12-14T09:00:00.000Z" },
      { itemId: "item_sales_0001", item: "{}", openedAt: "not a date" },
    ]);
  };

  it("send pins in their old order and opens with their original times, then delete the local rows", async () => {
    const { list, state, sent, db } = await setup();
    await seed(db);

    const listed = await list();

    expect(sent.filter((request) => request.method === "PUT").map((request) => request.path)).toEqual([
      "/shortcuts/pins/item_queue_0001",
      "/shortcuts/pins/item_notes_0001",
      "/shortcuts/pins/item_gone_00001",
    ]);
    expect([...state.pins.keys()]).toEqual(["item_queue_0001", "item_notes_0001"]);
    const imported = sent.find((request) => request.method === "POST" && request.path === "/shortcuts/opens");
    expect(imported?.body).toEqual({
      opens: [
        { itemId: "item_sales_0001", openedAt: "2026-11-30T09:00:00.000Z" },
        { itemId: "item_queue_0001", openedAt: "2026-12-12T09:00:00.000Z" },
        { itemId: "item_queue_0001", openedAt: "2026-12-14T09:00:00.000Z" },
      ],
    });
    expect(listed.pins.map((entry) => entry.itemId)).toEqual(["item_queue_0001", "item_notes_0001"]);
    expect(listed.recent).toHaveLength(3);
    expect(await db.select().from(drivePins)).toEqual([]);
    expect(await db.select().from(driveOpens)).toEqual([]);
  });

  it("send the local rows once, even when many calls arrive together", async () => {
    const { shortcuts, sent, db } = await setup();
    await seed(db);
    await Promise.all([shortcuts.list(), shortcuts.list(), shortcuts.opened("item_queue_0001")]);
    await shortcuts.list();
    expect(sent.filter((request) => request.path === "/shortcuts/opens")).toHaveLength(1);
    expect(sent.filter((request) => request.path === "/shortcuts/pins/item_queue_0001")).toHaveLength(1);
  });

  it("keep the local rows while the Drive is unreachable and send them on a later call", async () => {
    const { shortcuts, state, later, db } = await setup();
    await seed(db);
    state.reachable = false;
    await shortcuts.list();
    expect(await db.select().from(drivePins)).toHaveLength(4);
    expect(await db.select().from(driveOpens)).toHaveLength(5);

    state.reachable = true;
    await shortcuts.list();
    expect(await db.select().from(drivePins)).toHaveLength(4);

    later(carryOverRetryMs + 1);
    await shortcuts.list();
    expect(await db.select().from(drivePins)).toEqual([]);
    expect(await db.select().from(driveOpens)).toEqual([]);
    expect(state.opens).toHaveLength(3);
  });

  it("do nothing when there is nothing local, and stop writing to the local tables", async () => {
    const { routes, sent, db } = await setup();
    await routes.request("/shortcuts/pins/item_queue_0001", { method: "PUT" });
    await routes.request("/shortcuts/opens/item_queue_0001", { method: "POST" });
    expect(sent.some((request) => request.path === "/shortcuts/opens")).toBe(false);
    expect(await db.select().from(drivePins)).toEqual([]);
    expect(await db.select().from(driveOpens)).toEqual([]);
  });
});
