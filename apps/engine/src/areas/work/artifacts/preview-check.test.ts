import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startTestEngine } from "../../code/test-engine.ts";
import { createPreviewCheck, previewCheckText } from "./preview-check.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe("artifact preview check", () => {
  it("makes an app artifact whose preview page and runtime load", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-preview-")));
    const { engine, call, close } = await startTestEngine(join(base, "data"));
    cleanups.push(async () => {
      await close();
      rmSync(base, { recursive: true, force: true });
    });
    const artifact = await createPreviewCheck(engine.database.db);
    const link = await call("GET", `/api/artifacts/${artifact.id}/versions/1/preview-url`);
    expect(link.status).toBe(200);
    const url = String(link.body.url);
    const token = await engine.auth.createSession();
    const headers = { host: "127.0.0.1:4310", cookie: `${engine.auth.cookieName()}=${token}` };
    const page = await engine.app.request(`http://127.0.0.1:4310${url}`, { headers });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(previewCheckText);
    const runtime = /<script src="(\/api\/artifact-runtime\/react\.js[^"]*)"/.exec(html)?.[1];
    expect(runtime).toBeDefined();
    const script = await engine.app.request(`http://127.0.0.1:4310${runtime ?? ""}`, { headers });
    expect(script.status).toBe(200);
    expect(await script.text()).toContain("__polenRequire");
    await artifact.remove();
    expect((await call("GET", `/api/artifacts/${artifact.id}`)).status).toBe(404);
  });
});
