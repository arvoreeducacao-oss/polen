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

const accessList = {
  owner: { id: "person_iara_001", name: "Iara Teles", email: "iara@northwind.example.com" },
  entries: [
    {
      principal: { kind: "group", id: "group_sales_01" },
      name: "Sales",
      email: null,
      members: 16,
      role: "editor",
      inheritedFrom: { id: "folder_pricing", title: "Pricing" },
    },
  ],
  canShare: true,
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
      seen.push({
        method,
        path: `${url.pathname}${url.search}`,
        body: typeof init?.body === "string" ? init.body : "",
      });
      if (url.pathname === "/drive/api/directory") {
        return Response.json({
          results: [
            {
              principal: { kind: "person", id: "person_bruno01" },
              name: "Bruno Sato",
              email: "bruno@northwind.example.com",
              members: null,
            },
          ],
        });
      }
      if (url.pathname.endsWith("/access") || url.pathname.endsWith("/grants")) return Response.json(accessList);
      if (url.pathname === "/drive/api/items/item_pricing_01/versions") {
        return Response.json({
          versions: [
            { number: 2, author: null, createdAt: "2026-11-25T12:00:00.000Z" },
            { number: 1, author: null, createdAt: "2026-11-25T11:00:00.000Z" },
          ],
        });
      }
      if (url.pathname === "/drive/api/items/item_pricing_01/versions/1/restore") {
        return Response.json(
          {
            id: "item_pricing_01",
            kind: "artifact",
            title: "Pricing",
            parentId: null,
            ownerId: "person_iara_001",
            teamFolder: false,
            currentVersion: 3,
            access: { owner: true, role: null },
            starred: false,
            createdAt: "2026-11-25T11:00:00.000Z",
            updatedAt: "2026-11-25T12:30:00.000Z",
            trashedAt: null,
          },
          { status: 201 },
        );
      }
      if (url.pathname === "/drive/api/admin/policy") {
        return Response.json(
          method === "PUT"
            ? JSON.parse(String(init?.body))
            : { sharing: "editors", teamFolders: "admins", trashDays: 30, offlineCopyDays: 30 },
        );
      }
      if (url.pathname === "/drive/api/admin/audit") {
        return Response.json({
          events: [
            {
              seq: 41,
              at: "2026-11-25T12:00:00.000Z",
              actor: null,
              action: "item.transferred",
              item: null,
              details: { items: 3 },
            },
          ],
          next: null,
        });
      }
      if (url.pathname.endsWith("/access-requests") && method === "POST") {
        return Response.json({ requested: true }, { status: 201 });
      }
      if (url.pathname.includes("/access-requests/") && method === "DELETE") return Response.json(accessList);
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch,
  });
  const routes = driveRoutes(client, { links: new DriveLinks(current.engine.database.db), saver: null });
  return { routes, seen };
}

describe("sharing through the engine", () => {
  it("passes the access list, a grant and a directory search through, checked against the contract", async () => {
    const { routes, seen } = await setup();
    const access = await routes.request("/items/item_pricing_01/access");
    expect(await access.json()).toEqual(accessList);

    const grant = await routes.request("/items/item_pricing_01/grants", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ principal: { kind: "person", id: "person_bruno01" }, role: "commenter" }),
    });
    expect(grant.status).toBe(200);

    const found = await routes.request("/directory?q=bru%20no");
    expect(((await found.json()) as { results: unknown[] }).results).toHaveLength(1);

    expect(seen.map((call) => [call.method, call.path])).toEqual([
      ["GET", "/drive/api/items/item_pricing_01/access"],
      ["PUT", "/drive/api/items/item_pricing_01/grants"],
      ["GET", "/drive/api/directory?q=bru+no"],
    ]);
    expect(JSON.parse(seen[1]?.body ?? "{}")).toEqual({
      principal: { kind: "person", id: "person_bruno01" },
      role: "commenter",
    });
  });

  it("refuses a grant to anything but a company person or group, before calling the Drive", async () => {
    const { routes, seen } = await setup();
    const response = await routes.request("/items/item_pricing_01/grants", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ principal: { kind: "email", id: "mallory@elsewhere.example.org" }, role: "viewer" }),
    });
    expect(response.status).toBe(400);
    expect((await routes.request("/directory?q=")).status).toBe(400);
    expect(seen).toEqual([]);
  });

  it("passes a request for access and its dismissal through", async () => {
    const { routes, seen } = await setup();
    const asked = await routes.request("/items/item_pricing_01/access-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "editor" }),
    });
    expect(asked.status).toBe(201);
    expect(await asked.json()).toEqual({ requested: true });
    const dismissed = await routes.request("/items/item_pricing_01/access-requests/person_bruno01", {
      method: "DELETE",
    });
    expect(await dismissed.json()).toEqual(accessList);
    expect(seen.map((call) => [call.method, call.path])).toEqual([
      ["POST", "/drive/api/items/item_pricing_01/access-requests"],
      ["DELETE", "/drive/api/items/item_pricing_01/access-requests/person_bruno01"],
    ]);
    const owner = await routes.request("/items/item_pricing_01/access-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "owner" }),
    });
    expect(owner.status).toBe(400);
  });

  it("passes the Drive policy and the audit log through for admins, checked against the contract", async () => {
    const { routes, seen } = await setup();
    expect(await (await routes.request("/admin/policy")).json()).toEqual({
      sharing: "editors",
      teamFolders: "admins",
      trashDays: 30,
      offlineCopyDays: 30,
      aiReadsDrive: true,
      appWrites: "ask",
      screensReadOnly: false,
    });
    const saved = await routes.request("/admin/policy", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sharing: "owners", teamFolders: "admins", trashDays: 14, offlineCopyDays: null }),
    });
    expect(await saved.json()).toMatchObject({ sharing: "owners", trashDays: 14 });
    const refused = await routes.request("/admin/policy", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sharing: "anyone", teamFolders: "admins", trashDays: 14, offlineCopyDays: null }),
    });
    expect(refused.status).toBe(400);
    const audit = await routes.request("/admin/audit?limit=20&before=50&action=item.transferred");
    expect(((await audit.json()) as { events: unknown[] }).events).toHaveLength(1);
    expect((await routes.request("/admin/audit?limit=5000")).status).toBe(400);
    expect(seen.map((call) => [call.method, call.path])).toEqual([
      ["GET", "/drive/api/admin/policy"],
      ["PUT", "/drive/api/admin/policy"],
      ["GET", "/drive/api/admin/audit?before=50&limit=20&action=item.transferred"],
    ]);
  });

  it("passes the version list and a restore through", async () => {
    const { routes, seen } = await setup();
    const list = await routes.request("/items/item_pricing_01/versions");
    expect(((await list.json()) as { versions: unknown[] }).versions).toHaveLength(2);
    const restored = await routes.request("/items/item_pricing_01/versions/1/restore", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ baseVersion: 2 }),
    });
    expect(restored.status).toBe(201);
    expect(await restored.json()).toMatchObject({ currentVersion: 3 });
    const malformed = await routes.request("/items/item_pricing_01/versions/1/restore", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ baseVersion: -1 }),
    });
    expect(malformed.status).toBe(400);
    expect(seen.map((call) => [call.method, call.path])).toEqual([
      ["GET", "/drive/api/items/item_pricing_01/versions"],
      ["POST", "/drive/api/items/item_pricing_01/versions/1/restore"],
    ]);
  });
});
