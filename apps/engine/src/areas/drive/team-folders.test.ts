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

const sales = {
  id: "item_sales_001",
  kind: "folder",
  title: "Sales",
  parentId: null,
  ownerId: null,
  ownerName: null,
  teamFolder: true,
  currentVersion: 0,
  access: { owner: false, role: "editor" },
  starred: false,
  createdAt: "2026-11-25T12:00:00.000Z",
  updatedAt: "2026-11-25T12:00:00.000Z",
  trashedAt: null,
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
      if (url.pathname === "/drive/api/team-folders") return Response.json({ items: [sales], canCreate: true });
      if (url.pathname === "/drive/api/folders") return Response.json(sales, { status: 201 });
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch,
  });
  const routes = driveRoutes(client, { links: new DriveLinks(current.engine.database.db), saver: null });
  return { routes, seen };
}

describe("team folders through the engine", () => {
  it("lists them and creates one for a group, checked against the contract", async () => {
    const { routes, seen } = await setup();
    expect(await (await routes.request("/team-folders")).json()).toEqual({ items: [sales], canCreate: true });

    const created = await routes.request("/folders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Sales", parentId: null, teamGroupId: "group_sales_01" }),
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ teamFolder: true, ownerId: null });
    expect(JSON.parse(seen[1]?.body ?? "{}")).toEqual({
      title: "Sales",
      parentId: null,
      teamGroupId: "group_sales_01",
    });
  });
});
