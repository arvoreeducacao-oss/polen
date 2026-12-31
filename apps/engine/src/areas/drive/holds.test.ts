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

const hold = {
  id: "hold_claim_001",
  name: "Employment claim",
  note: null,
  target: {
    kind: "person",
    person: { id: "person_rita_001", name: "Rita Faria", email: "rita@northwind.example.com" },
  },
  items: 214,
  inTrash: 12,
  createdAt: "2026-11-25T12:00:00.000Z",
  createdBy: { id: "person_iara_001", name: "Iara Teles" },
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
      if (url.pathname === "/drive/api/admin/holds" && method === "GET") return Response.json({ holds: [hold] });
      if (url.pathname === "/drive/api/admin/holds" && method === "POST") return Response.json(hold, { status: 201 });
      if (url.pathname === "/drive/api/admin/holds/preview") return Response.json({ items: 214, inTrash: 12 });
      if (url.pathname === "/drive/api/admin/holds/hold_claim_001") return Response.json({ released: true });
      if (url.pathname === "/drive/api/admin/people") {
        return Response.json({
          people: [
            {
              id: "person_rita_001",
              name: "Rita Faria",
              email: "rita@northwind.example.com",
              active: false,
              inactiveSince: "2026-11-16T12:00:00.000Z",
            },
          ],
        });
      }
      if (url.pathname === "/drive/api/admin/folders") {
        return Response.json({
          folders: [
            { id: "folder_claim_1", title: "Claim", ownerName: "Iara Teles", teamFolder: false, path: ["Legal"] },
          ],
        });
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch,
  });
  const routes = driveRoutes(client, { links: new DriveLinks(current.engine.database.db), saver: null });
  return { routes, seen };
}

describe("legal holds through the engine", () => {
  it("passes holds, the preview, release and the admin searches through, checked against the contract", async () => {
    const { routes, seen } = await setup();
    expect(await (await routes.request("/admin/holds")).json()).toEqual({ holds: [hold] });
    expect(await (await routes.request("/admin/holds/preview?kind=person&id=person_rita_001")).json()).toEqual({
      items: 214,
      inTrash: 12,
    });
    const created = await routes.request("/admin/holds", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Employment claim", target: { kind: "person", id: "person_rita_001" } }),
    });
    expect(created.status).toBe(201);
    expect(await (await routes.request("/admin/holds/hold_claim_001", { method: "DELETE" })).json()).toEqual({
      released: true,
    });
    expect(
      ((await (await routes.request("/admin/people?q=rita")).json()) as { people: unknown[] }).people,
    ).toHaveLength(1);
    expect(
      ((await (await routes.request("/admin/folders?q=claim")).json()) as { folders: unknown[] }).folders,
    ).toHaveLength(1);
    expect(seen.map((call) => `${call.method} ${call.path}`)).toEqual([
      "GET /drive/api/admin/holds",
      "GET /drive/api/admin/holds/preview?kind=person&id=person_rita_001",
      "POST /drive/api/admin/holds",
      "DELETE /drive/api/admin/holds/hold_claim_001",
      "GET /drive/api/admin/people?q=rita",
      "GET /drive/api/admin/folders?q=claim",
    ]);
  });

  it("refuses malformed requests before calling the Drive", async () => {
    const { routes, seen } = await setup();
    expect((await routes.request("/admin/holds/preview?kind=group&id=group_sales_01")).status).toBe(400);
    const bad = await routes.request("/admin/holds", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x", target: { kind: "person", id: "person_rita_001" }, public: true }),
    });
    expect(bad.status).toBe(400);
    expect((await routes.request("/admin/people?q=")).status).toBe(400);
    expect(seen).toEqual([]);
  });
});
