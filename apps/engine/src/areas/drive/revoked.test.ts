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

async function setup(answer: () => Response) {
  current = await testEngine();
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async () => answer()) as typeof fetch,
  });
  return driveRoutes(client, { links: new DriveLinks(current.engine.database.db), saver: null });
}

describe("a signature the Drive refuses", () => {
  it("answers 403 with the reason, like a removed device, and keeps other server errors as 502", async () => {
    const signedOut = await setup(() => Response.json({ error: "signed_out" }, { status: 401 }));
    const trash = await signedOut.request("/trash");
    expect(trash.status).toBe(403);
    expect(await trash.json()).toEqual({ error: "signed_out" });
    current?.close();
    const broken = await setup(() => Response.json({ error: "internal" }, { status: 500 }));
    expect((await broken.request("/mine")).status).toBe(502);
  });
});
