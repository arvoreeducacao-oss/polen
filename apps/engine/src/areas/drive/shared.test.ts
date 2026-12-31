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

async function setup() {
  current = await testEngine();
  const seen: string[] = [];
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      seen.push(`${url.pathname}${url.search}`);
      return Response.json({ items: [] });
    }) as typeof fetch,
  });
  return { routes: driveRoutes(client, { links: new DriveLinks(current.engine.database.db), saver: null }), seen };
}

describe("what was shared with me, through the engine", () => {
  it("passes the search text and the order to the Drive", async () => {
    const { routes, seen } = await setup();
    expect(await (await routes.request("/shared")).json()).toEqual({ items: [] });
    await routes.request(`/shared?q=${encodeURIComponent("  renewal risk ")}&order=oldest`);
    expect(seen).toEqual(["/drive/api/shared?order=newest", "/drive/api/shared?order=oldest&q=renewal+risk"]);
  });

  it("refuses an unknown order before calling the Drive", async () => {
    const { routes, seen } = await setup();
    expect((await routes.request("/shared?order=sideways")).status).toBe(400);
    expect(seen).toEqual([]);
  });
});
