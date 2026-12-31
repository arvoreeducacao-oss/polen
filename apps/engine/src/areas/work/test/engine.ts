import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine, type Engine } from "../../../app.ts";
import { testIdentity } from "../../../auth/test-identity.ts";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { requestMarkerHeader, requestMarkerValue } from "@polen/shared";

export type TestEngine = {
  engine: Engine;
  keys: MemoryKeyStore;
  dataDir: string;
  get: (path: string, init?: RequestInit) => Promise<Response>;
  send: (path: string, method: string, body?: unknown) => Promise<Response>;
  anonymous: (path: string) => Promise<Response>;
  close: () => void;
};

export async function testEngine(): Promise<TestEngine> {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-work-"));
  const keys = new MemoryKeyStore();
  const identity = testIdentity();
  const engine = await createEngine(
    { mode: "server", dataDir, host: "127.0.0.1", port: 4999, webDir: null, devOrigins: [], server: identity.server },
    { keys, database: await openDatabase({ memory: true }), cliEnv: { PATH: "" }, identityKey: identity.key },
  );
  const get = async (path: string, init: RequestInit = {}) =>
    engine.app.request(`http://127.0.0.1:4999${path}`, {
      ...init,
      headers: {
        ...identity.headers(init.method ?? "GET", path),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  const send = async (path: string, method: string, body?: unknown) =>
    engine.app.request(`http://127.0.0.1:4999${path}`, {
      method,
      headers: {
        ...identity.headers(method, path),
        [requestMarkerHeader]: requestMarkerValue,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const anonymous = async (path: string) =>
    engine.app.request(`http://127.0.0.1:4999${path}`, { headers: identity.anonymous("GET", path) });
  return {
    engine,
    keys,
    dataDir,
    get,
    send,
    anonymous,
    close: () => {
      engine.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
