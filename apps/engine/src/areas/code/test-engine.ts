import { execFileSync } from "node:child_process";
import { createEngine, type Engine } from "../../app.ts";
import type { CompanyClient } from "../../company/client.ts";
import { openDatabase, type DatabaseHandle } from "../../db/client.ts";
import { MemoryKeyStore } from "../../keystore/key-store.ts";
import type { WorkspaceHost } from "../../workspace-host/index.ts";
import { requestMarkerHeader, requestMarkerValue } from "@polen/shared";

export type TestCall = (
  method: string,
  path: string,
  body?: unknown,
) => Promise<{ status: number; body: Record<string, unknown> }>;

export type TestEngine = { engine: Engine; database: DatabaseHandle; call: TestCall; close: () => Promise<void> };

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
}

export function commitAll(cwd: string, message: string): void {
  const author = ["-c", "user.name=Iara", "-c", "user.email=iara@northwind.example"];
  git(cwd, ...author, "add", ".");
  git(cwd, ...author, "commit", "-q", "-m", message);
}

export async function startTestEngine(
  dataDir: string,
  options: { workspace?: WorkspaceHost; workRoot?: string; company?: CompanyClient; cliEnv?: NodeJS.ProcessEnv } = {},
): Promise<TestEngine> {
  const database = await openDatabase({ memory: true });
  const engine = await createEngine(
    {
      mode: "local",
      dataDir,
      host: "127.0.0.1",
      port: 4310,
      webDir: null,
      devOrigins: [],
      ...(options.workRoot ? { workRoot: options.workRoot } : {}),
    },
    {
      keys: new MemoryKeyStore(),
      database,
      ...(options.workspace ? { workspace: options.workspace } : {}),
      ...(options.company ? { company: options.company } : {}),
      ...(options.cliEnv ? { cliEnv: options.cliEnv } : {}),
    },
  );
  const token = await engine.auth.createSession();
  const call: TestCall = async (method, path, body) => {
    const response = await engine.app.request(`http://127.0.0.1:4310${path}`, {
      method,
      headers: {
        host: "127.0.0.1:4310",
        cookie: `${engine.auth.cookieName()}=${token}`,
        [requestMarkerHeader]: requestMarkerValue,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const close = async () => {
    const all = await engine.services.repository.listConversations({ kind: "code", limit: 50 });
    for (const conversation of all) engine.services.runner.stop(conversation.id);
    const deadline = Date.now() + 5000;
    while (all.some((conversation) => engine.services.runner.isRunning(conversation.id)) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    engine.close();
  };
  return { engine, database, call, close };
}
