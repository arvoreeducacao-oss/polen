import { afterEach, describe, expect, it } from "vitest";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { DriveClient } from "./client.ts";
import { DriveLinks } from "./links.ts";
import { driveRoutes } from "./routes.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const trashed = {
  id: "item_pricing_01",
  kind: "folder",
  title: "Pricing 2027",
  parentId: null,
  ownerId: "person_iara_001",
  ownerName: "Iara Teles",
  teamFolder: false,
  currentVersion: 0,
  access: { owner: true, role: null },
  starred: false,
  createdAt: "2026-11-20T12:00:00.000Z",
  updatedAt: "2026-11-24T12:00:00.000Z",
  trashedAt: "2026-11-25T12:00:00.000Z",
};

async function setup() {
  current = await testEngine();
  const seen: { method: string; path: string; body: string }[] = [];
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      seen.push({ method, path: url.pathname, body: typeof init?.body === "string" ? init.body : "" });
      if (url.pathname === "/drive/api/trash" && method === "GET") {
        return Response.json({ items: [trashed], trashDays: 30 });
      }
      if (url.pathname === "/drive/api/trash" && method === "POST") return Response.json({ trashed: 1 });
      if (url.pathname === "/drive/api/trash/item_pricing_01/restore") {
        return Response.json({ ...trashed, trashedAt: null });
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch,
  });
  const routes = driveRoutes(client, { links: new DriveLinks(current.engine.database.db), saver: null });
  return { routes, seen };
}

describe("the trash through the engine", () => {
  it("lists, trashes and restores through the Drive, checked against the contract", async () => {
    const { routes, seen } = await setup();
    expect(await (await routes.request("/trash")).json()).toEqual({ items: [trashed], trashDays: 30 });

    const sent = await routes.request("/trash", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ itemIds: ["item_pricing_01"] }),
    });
    expect(await sent.json()).toEqual({ trashed: 1 });

    const restored = await routes.request("/trash/item_pricing_01/restore", { method: "POST" });
    expect(await restored.json()).toMatchObject({ id: "item_pricing_01", trashedAt: null });

    expect(seen.map((call) => [call.method, call.path])).toEqual([
      ["GET", "/drive/api/trash"],
      ["POST", "/drive/api/trash"],
      ["POST", "/drive/api/trash/item_pricing_01/restore"],
    ]);
    expect(JSON.parse(seen[1]?.body ?? "{}")).toEqual({ itemIds: ["item_pricing_01"] });
  });

  it("refuses an empty or malformed request before calling the Drive", async () => {
    const { routes, seen } = await setup();
    const empty = await routes.request("/trash", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ itemIds: [] }),
    });
    expect(empty.status).toBe(400);
    expect((await routes.request("/trash/..%2Fadmin/restore", { method: "POST" })).status).toBe(404);
    expect(seen).toEqual([]);
  });
});
