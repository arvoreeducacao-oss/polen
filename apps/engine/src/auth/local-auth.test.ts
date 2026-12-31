import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startTestEngine, type TestEngine } from "../areas/code/test-engine.ts";

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function localEngine(): Promise<TestEngine> {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-local-auth-"));
  const engine = await startTestEngine(dataDir);
  cleanups.push(async () => {
    await engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return engine;
}

describe("session cookie of the local engine", () => {
  it("is named after the product and the port, and the old name is still read", async () => {
    const { engine } = await localEngine();
    expect(engine.auth.cookieName()).toBe("polen_session_4310");
    expect(engine.auth.legacyCookieName()).toBe("moss_session_4310");
    const token = await engine.auth.createSession();
    const ask = (cookie: string) =>
      engine.app.request("http://127.0.0.1:4310/api/me", {
        headers: { host: "127.0.0.1:4310", cookie },
      });
    expect((await ask(`${engine.auth.cookieName()}=${token}`)).status).toBe(200);
    expect((await ask(`${engine.auth.legacyCookieName()}=${token}`)).status).toBe(200);
    expect((await ask("other_session_4310=" + token)).status).toBe(401);
  });
});
