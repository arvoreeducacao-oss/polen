import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { identityHeaders, signIdentity } from "@polen/identity";
import { callSlot, deriveSlotKey } from "@polen/identity/handover";
import { SlotState, slotStatePath, slotTakeOverPath, type SlotName } from "@polen/shared/handover";

const computer = "moss-test";
const person = { sub: "northwind-ada", email: "ada@northwind.example.com", name: "Ada" };
const publicOrigin = "https://polen.northwind.example.com";
const modelHost = "models.northwind.example.com";

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function until<T>(read: () => Promise<T | null | undefined | false>, limitMs = 20_000): Promise<T> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await sleep(25);
  }
  throw new Error("timed_out");
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export type SlowModel = { server: Server; port: number; finish: () => void };

export async function slowModel(words: string[]): Promise<SlowModel> {
  let finish = () => undefined as void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const model: SlowModel = { server: createServer(), port: 0, finish };
  model.server.on("request", (request, response) => {
    request.resume();
    if (request.url?.endsWith("/models")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ object: "list", data: [{ id: "slow-1", object: "model" }] }));
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (delta: object, finish: string | null) =>
      `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", model: "slow-1", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    void (async () => {
      for (const [index, word] of words.entries()) {
        if (index === words.length - 1) await finished;
        if (response.destroyed) return;
        response.write(chunk({ role: "assistant", content: word }, null));
        await sleep(20);
      }
      response.write(chunk({}, "stop"));
      response.end("data: [DONE]\n\n");
    })();
  });
  await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
  model.port = (model.server.address() as AddressInfo).port;
  return model;
}

export type Answer = { status: number; body: Record<string, unknown> };

export class TestComputer {
  readonly key = randomBytes(32);
  readonly ports: Record<SlotName, number>;
  readonly doors: Partial<Record<SlotName, ChildProcess>> = {};
  private readonly home = mkdtempSync(join(tmpdir(), "polen-home-"));
  private readonly work = realpathSync(mkdtempSync(join(tmpdir(), "polen-work-")));
  private readonly run = mkdtempSync(join(tmpdir(), "polen-run-"));
  private readonly masterKey = randomBytes(32).toString("base64");
  private readonly gitProxyPort: number;
  private readonly modelPort: number;
  private workbench: ChildProcess | null = null;
  output = "";

  private constructor(ports: Record<SlotName, number>, gitProxyPort: number, modelPort: number) {
    this.ports = ports;
    this.gitProxyPort = gitProxyPort;
    this.modelPort = modelPort;
  }

  static async create(modelPort = 9): Promise<TestComputer> {
    const [a, b, git] = [await freePort(), await freePort(), await freePort()];
    return new TestComputer({ a, b }, git, modelPort);
  }

  folder(name: string): string {
    const path = join(this.work, name);
    mkdirSync(path, { recursive: true });
    return path;
  }

  private get workbenchSocket(): string {
    return join(this.run, "workbench.sock");
  }

  async startWorkbench(): Promise<void> {
    const script = fileURLToPath(new URL("../../../workbench/src/main.ts", import.meta.url));
    this.workbench = this.launch(script, {
      POLEN_WORKBENCH_SOCKET: this.workbenchSocket,
      POLEN_WORK_ROOT: this.work,
    });
    await sleep(500);
  }

  startSlot(slot: SlotName, extra: NodeJS.ProcessEnv = {}): ChildProcess {
    const door = this.launch(fileURLToPath(new URL("./main.ts", import.meta.url)), {
      POLEN_SLOT: slot,
      POLEN_PORT: String(this.ports[slot]),
      POLEN_PEER_PORT: String(this.ports[slot === "a" ? "b" : "a"]),
      POLEN_GIT_PROXY_PORT: String(this.gitProxyPort),
      POLEN_MODE: "server",
      POLEN_DATA_DIR: this.home,
      POLEN_WORK_ROOT: this.work,
      POLEN_WORKBENCH_SOCKET: this.workbenchSocket,
      POLEN_COMPUTER: computer,
      POLEN_OWNER: person.email,
      POLEN_PUBLIC_ORIGIN: publicOrigin,
      POLEN_IDENTITY_KEY: this.key.toString("base64"),
      POLEN_MASTER_KEY: this.masterKey,
      POLEN_INTERNAL_HOSTS: `${modelHost}=http://127.0.0.1:${this.modelPort}`,
      ...extra,
    });
    this.doors[slot] = door;
    return door;
  }

  private launch(script: string, env: NodeJS.ProcessEnv): ChildProcess {
    const child = spawn(process.execPath, [script], {
      env: { PATH: process.env.PATH, HOME: this.home, TMPDIR: this.run, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", (data: Buffer) => (this.output += data.toString("utf8")));
    child.stderr?.on("data", (data: Buffer) => (this.output += data.toString("utf8")));
    return child;
  }

  headers(method: string, path: string, signed: typeof person | null = person): Record<string, string> {
    return {
      ...identityHeaders(signIdentity({ key: this.key, method, target: path, person: signed, computer })),
      origin: publicOrigin,
      "x-polen": "1",
    };
  }

  call(slot: SlotName, method: string, path: string, body?: unknown): Promise<Answer> {
    return new Promise((resolve) => {
      const request = httpRequest({
        host: "127.0.0.1",
        port: this.ports[slot],
        method,
        path,
        agent: false,
        headers: { ...this.headers(method, path), ...(body ? { "content-type": "application/json" } : {}) },
      });
      request.on("response", (response) => {
        let text = "";
        response.on("data", (data: Buffer) => (text += data.toString("utf8")));
        response.on("error", () => resolve({ status: 0, body: {} }));
        response.on("end", () => {
          try {
            resolve({ status: response.statusCode ?? 0, body: JSON.parse(text) as Record<string, unknown> });
          } catch {
            resolve({ status: response.statusCode ?? 0, body: {} });
          }
        });
      });
      request.on("error", () => resolve({ status: 0, body: {} }));
      request.end(body ? JSON.stringify(body) : undefined);
    });
  }

  async state(slot: SlotName): Promise<SlotState | null> {
    const answer = await this.control(slot, "GET", slotStatePath);
    return answer ? SlotState.parse(answer.body) : null;
  }

  takeOver(slot: SlotName) {
    return this.control(slot, "POST", slotTakeOverPath);
  }

  private control(slot: SlotName, method: "GET" | "POST", path: string) {
    return callSlot({
      origin: `http://127.0.0.1:${this.ports[slot]}`,
      method,
      path,
      key: deriveSlotKey(this.key),
      computer,
      timeoutMs: 5_000,
    });
  }

  async ready(slot: SlotName): Promise<void> {
    await until(async () => (await this.call(slot, "GET", "/api/health")).status === 200);
  }

  async connectModel(slot: SlotName): Promise<{ connectionId: string; modelId: string }> {
    const created = await this.call(slot, "POST", "/api/connections", {
      provider: "custom",
      label: "Slow",
      baseUrl: `https://${modelHost}/v1`,
      apiKey: "test",
    });
    const connection = created.body.connection as { id: string } | undefined;
    if (!connection) throw new Error(`no_connection ${JSON.stringify(created)}`);
    return { connectionId: connection.id, modelId: "slow-1" };
  }

  async close(): Promise<void> {
    const children = [this.doors.a, this.doors.b, this.workbench].filter((child) => child && child.exitCode === null);
    await Promise.all(
      children.map(
        (child) =>
          new Promise<void>((resolve) => {
            child?.once("exit", () => resolve());
            child?.kill("SIGTERM");
          }),
      ),
    );
    for (const folder of [this.home, this.work, this.run]) rmSync(folder, { recursive: true, force: true });
  }
}
