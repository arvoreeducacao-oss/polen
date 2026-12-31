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

const result = {
  item: {
    id: "item_pricing_01",
    kind: "conversation",
    title: "Discount policy for nonprofits",
    parentId: "folder_board_1",
    ownerId: "person_iara_001",
    ownerName: "Iara Teles",
    teamFolder: false,
    currentVersion: 2,
    access: { owner: false, role: "viewer" },
    starred: false,
    createdAt: "2026-11-20T12:00:00.000Z",
    updatedAt: "2026-11-24T12:00:00.000Z",
    trashedAt: null,
  },
  snippet: "Nonprofits get 30% off any plan, yearly billing only.",
  path: ["Board"],
};

async function setup() {
  current = await testEngine();
  const seen: string[] = [];
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      seen.push(`${url.pathname}${url.search}`);
      if (url.pathname === "/drive/api/search") return Response.json({ results: [result] });
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch,
  });
  const routes = driveRoutes(client, { links: new DriveLinks(current.engine.database.db), saver: null });
  return { routes, seen };
}

describe("Drive search through the engine", () => {
  it("forwards only the validated filters and checks the answer against the contract", async () => {
    const { routes, seen } = await setup();
    const found = await routes.request(
      "/search?q=nonprofit%20discount&kind=conversation&kind=artifact&limit=5&extra=1",
    );
    expect(await found.json()).toEqual({ results: [result] });
    expect(seen).toEqual(["/drive/api/search?q=nonprofit+discount&limit=5&kind=conversation&kind=artifact"]);
  });

  it("refuses an empty or malformed query before calling the Drive", async () => {
    const { routes, seen } = await setup();
    expect((await routes.request("/search?q=")).status).toBe(400);
    expect((await routes.request("/search?q=x&kind=spreadsheet")).status).toBe(400);
    expect((await routes.request("/search?q=x&limit=500")).status).toBe(400);
    expect(seen).toEqual([]);
  });
});
