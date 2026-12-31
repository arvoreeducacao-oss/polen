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

const content = "a".repeat(64);
const stale = "b".repeat(64);
const wrongType = "c".repeat(64);

async function setup() {
  current = await testEngine();
  const seen: string[] = [];
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      seen.push(`${url.pathname}${url.search}`);
      const asked = url.searchParams.get("content");
      if (asked === stale) return Response.json({ error: "version_conflict" }, { status: 409 });
      if (asked === wrongType) return new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } });
      return new Response(new Uint8Array([82, 73, 70, 70]), { headers: { "content-type": "image/webp" } });
    }) as typeof fetch,
  });
  const routes = driveRoutes(client, { links: new DriveLinks(current.engine.database.db), saver: null });
  return { routes, seen };
}

describe("frame pictures through the engine", () => {
  it("passes the frame, width and content to the Drive and answers its picture", async () => {
    const { routes, seen } = await setup();
    const answer = await routes.request(`/items/item_signup_01/design-pictures/f_phone01?width=960&content=${content}`);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("image/webp");
    expect(answer.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    expect([...new Uint8Array(await answer.arrayBuffer())]).toEqual([82, 73, 70, 70]);
    expect(seen).toEqual([`/drive/api/items/item_signup_01/design-pictures/f_phone01?width=960&content=${content}`]);
  });

  it("passes the size of the frame when the canvas sends it, and refuses an odd one", async () => {
    const { routes, seen } = await setup();
    const path = "/items/item_signup_01/design-pictures/f_phone01";
    expect((await routes.request(`${path}?width=960&frame=572x733&content=${content}`)).status).toBe(200);
    expect((await routes.request(`${path}?width=960&frame=big&content=${content}`)).status).toBe(404);
    expect(seen).toEqual([`/drive/api${path}?width=960&frame=572x733&content=${content}`]);
  });

  it("passes on the Drive refusal so the canvas draws the frame itself", async () => {
    const { routes } = await setup();
    const refused = await routes.request(`/items/item_signup_01/design-pictures/f_phone01?width=320&content=${stale}`);
    expect(refused.status).toBe(409);
    const odd = await routes.request(`/items/item_signup_01/design-pictures/f_phone01?width=320&content=${wrongType}`);
    expect(odd.status).toBe(502);
  });

  it("refuses odd widths, frame ids and contents before asking the Drive", async () => {
    const { routes, seen } = await setup();
    for (const path of [
      `/items/item_signup_01/design-pictures/f_phone01?width=500&content=${content}`,
      `/items/item_signup_01/design-pictures/BAD?width=320&content=${content}`,
      "/items/item_signup_01/design-pictures/f_phone01?width=320&content=nope",
    ]) {
      expect((await routes.request(path)).status).toBe(404);
    }
    expect(seen).toEqual([]);
  });
});
