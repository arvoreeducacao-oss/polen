import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { WebSocket } from "ws";
import { z } from "zod";
import {
  AddExecutorFolderBody,
  ExecutorCloudMessage,
  ExecutorSettingsBody,
  executorMaxMessageBytes,
  executorProtocolVersion,
  oldestExecutorProtocol,
  type ExecutorDesktopMessage,
  type ExecutorFolder,
  type ExecutorPlan,
  type ExecutorRefusal,
  type ExecutorState,
  type ExecutorStatus,
} from "@polen/shared";
import { parseJson } from "../http/validation.ts";
import type { SettingsService } from "../settings/service.ts";
import { ExecutorFolderError, type ExecutorFolders } from "./folders.ts";
import type { ExecutorLog } from "./log.ts";

export const executorConnectPath = "/gateway/executor/connect";
const settingsKey = "executor";

const ExecutorSettings = z.object({ enabled: z.boolean().default(false) });

export type DeviceConnection = { url: string; headers: Record<string, string> };

export type ExecutorLink = {
  deviceConnection: (path: string) => DeviceConnection | null;
  onLinkChange: (listener: () => void) => () => void;
};

export type SharedFolders = {
  list: () => Promise<ExecutorFolder[]>;
  onChange: (listener: () => void) => () => void;
};

export type SharedPlans = {
  list: () => Promise<ExecutorPlan[]>;
  onChange: (listener: () => void) => () => void;
};

export type AskOutcome = { ok: true; value: unknown } | { ok: false; refusal: ExecutorRefusal };

type PendingAsk = { finish: (outcome: AskOutcome) => void };

export type ExecutorCall = {
  signal: AbortSignal;
  emit: (data: unknown) => void;
  onFeed: (listener: (data: unknown) => void) => void;
};

type RunningCall = { controller: AbortController; feeds: ((data: unknown) => void)[] };

export type ExecutorHandler = {
  run: (input: unknown, call: ExecutorCall) => Promise<unknown>;
  summary?: (input: unknown) => string | null;
};

export class ExecutorRefused extends Error {
  readonly refusal: ExecutorRefusal;
  constructor(refusal: ExecutorRefusal) {
    super(`executor_${refusal}`);
    this.name = "ExecutorRefused";
    this.refusal = refusal;
  }
}

export class ExecutorClient {
  private readonly link: ExecutorLink;
  private readonly settings: SettingsService;
  private readonly log: ExecutorLog;
  private readonly handlers: ReadonlyMap<string, ExecutorHandler>;
  private readonly folders: SharedFolders | null;
  private stopWatchingFolders: (() => void) | null = null;
  private readonly plans: SharedPlans | null;
  private stopWatchingPlans: (() => void) | null = null;
  private readonly asks = new Map<string, PendingAsk>();
  private askCounter = 0;
  private readonly retryMs: number;
  private readonly asleepRetryMs: number;
  private readonly maxRunning: number;
  private readonly running = new Map<string, RunningCall>();
  private enabled = false;
  private state: ExecutorState = "off";
  private socket: WebSocket | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private stopWatchingLink: (() => void) | null = null;
  private closed = false;

  constructor(options: {
    link: ExecutorLink;
    settings: SettingsService;
    log: ExecutorLog;
    handlers?: ReadonlyMap<string, ExecutorHandler>;
    folders?: SharedFolders;
    plans?: SharedPlans;
    retryMs?: number;
    asleepRetryMs?: number;
    maxRunning?: number;
  }) {
    this.link = options.link;
    this.settings = options.settings;
    this.log = options.log;
    this.handlers = options.handlers ?? new Map();
    this.folders = options.folders ?? null;
    this.plans = options.plans ?? null;
    this.retryMs = options.retryMs ?? 5_000;
    this.asleepRetryMs = options.asleepRetryMs ?? 60_000;
    this.maxRunning = options.maxRunning ?? 16;
  }

  async start(): Promise<void> {
    this.enabled = (await this.settings.read(settingsKey, ExecutorSettings)).enabled;
    this.stopWatchingLink = this.link.onLinkChange(() => this.restart());
    this.stopWatchingFolders = this.folders?.onChange(() => void this.shareFolders()) ?? null;
    this.stopWatchingPlans = this.plans?.onChange(() => void this.sharePlans()) ?? null;
    this.evaluate();
  }

  status(): ExecutorStatus {
    return {
      enabled: this.enabled,
      linked: this.link.deviceConnection(executorConnectPath) !== null,
      state: this.state,
    };
  }

  async setEnabled(enabled: boolean): Promise<ExecutorStatus> {
    this.enabled = enabled;
    await this.settings.write(settingsKey, { enabled });
    this.restart();
    return this.status();
  }

  close(): void {
    this.closed = true;
    this.stopWatchingLink?.();
    this.stopWatchingFolders?.();
    this.stopWatchingPlans?.();
    this.disconnect();
  }

  private restart(): void {
    this.disconnect();
    this.evaluate();
  }

  private evaluate(): void {
    if (this.closed) return;
    if (!this.enabled || !this.link.deviceConnection(executorConnectPath)) {
      this.state = "off";
      return;
    }
    if (!this.socket && !this.retryTimer) this.connect();
  }

  private retry(delayMs: number): void {
    if (this.retryTimer || this.closed) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.evaluate();
    }, delayMs);
  }

  private disconnect(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.stopRunning();
    this.dropAsks();
    const socket = this.socket;
    this.socket = null;
    socket?.removeAllListeners();
    socket?.on("error", () => undefined);
    socket?.close();
  }

  ask(op: string, input: unknown, options: { timeoutMs?: number } = {}): Promise<AskOutcome> {
    const socket = this.socket;
    if (!socket || this.state !== "connected") return Promise.resolve({ ok: false, refusal: "gone" });
    this.askCounter += 1;
    const id = `ask_${this.askCounter.toString(36).padStart(8, "0")}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish({ ok: false, refusal: "timed_out" }), options.timeoutMs ?? 120_000);
      const finish = (outcome: AskOutcome) => {
        if (!this.asks.has(id)) return;
        clearTimeout(timer);
        this.asks.delete(id);
        resolve(outcome);
      };
      this.asks.set(id, { finish });
      this.send(socket, { type: "ask", id, op, input });
    });
  }

  private dropAsks(): void {
    for (const ask of [...this.asks.values()]) ask.finish({ ok: false, refusal: "gone" });
  }

  private stopRunning(): void {
    for (const call of this.running.values()) call.controller.abort();
    this.running.clear();
  }

  private connect(): void {
    const connection = this.link.deviceConnection(executorConnectPath);
    if (!connection) return;
    this.state = "connecting";
    const socket = new WebSocket(connection.url, {
      headers: connection.headers,
      handshakeTimeout: 10_000,
      maxPayload: executorMaxMessageBytes,
    });
    this.socket = socket;
    socket.on("open", () => this.send(socket, { type: "hello", version: executorProtocolVersion }));
    socket.on("unexpected-response", (_request, response) => {
      response.resume();
      this.drop(socket);
      if (response.statusCode === 401 || response.statusCode === 403) {
        this.state = "refused";
        return;
      }
      if (response.statusCode === 503) {
        this.state = "asleep";
        this.retry(this.asleepRetryMs);
        return;
      }
      this.state = "failed";
      this.retry(this.retryMs);
    });
    socket.on("message", (raw: Buffer) => this.receive(socket, raw));
    socket.on("error", () => undefined);
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.stopRunning();
      this.dropAsks();
      if (this.state === "outdated") return;
      this.state = "connecting";
      this.retry(this.retryMs);
    });
  }

  private drop(socket: WebSocket): void {
    if (this.socket === socket) this.socket = null;
    socket.removeAllListeners();
    socket.on("error", () => undefined);
    socket.terminate();
  }

  private receive(socket: WebSocket, raw: Buffer): void {
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw.toString("utf8"));
    } catch {
      return;
    }
    const parsed = ExecutorCloudMessage.safeParse(decoded);
    if (!parsed.success) return;
    const message = parsed.data;
    switch (message.type) {
      case "welcome":
        if (message.version < oldestExecutorProtocol || message.version > executorProtocolVersion) {
          this.outdated(socket);
          return;
        }
        this.state = "connected";
        void this.shareFolders();
        void this.sharePlans();
        return;
      case "goodbye":
        this.outdated(socket);
        return;
      case "cancel":
        this.running.get(message.id)?.controller.abort();
        return;
      case "answer":
        this.asks.get(message.id)?.finish({ ok: true, value: message.value });
        return;
      case "declined":
        this.asks.get(message.id)?.finish({ ok: false, refusal: message.refusal });
        return;
      case "feed":
        for (const feed of this.running.get(message.id)?.feeds ?? []) feed(message.data);
        return;
      case "call":
        if (this.state !== "connected") return;
        void this.run(socket, message.id, message.op, message.input);
    }
  }

  private async sharePlans(): Promise<void> {
    const socket = this.socket;
    if (!this.plans || !socket || this.state !== "connected") return;
    const plans = await this.plans.list();
    if (this.socket === socket) this.send(socket, { type: "plans", plans });
  }

  private async shareFolders(): Promise<void> {
    const socket = this.socket;
    if (!this.folders || !socket || this.state !== "connected") return;
    const folders = await this.folders.list();
    if (this.socket === socket) this.send(socket, { type: "folders", folders });
  }

  private outdated(socket: WebSocket): void {
    this.state = "outdated";
    this.drop(socket);
  }

  private async run(socket: WebSocket, id: string, op: string, input: unknown): Promise<void> {
    if (this.running.has(id)) return;
    const handler = this.handlers.get(op);
    if (!this.enabled) return this.refuse(socket, id, op, "turned_off");
    if (!handler) return this.refuse(socket, id, op, "unsupported");
    if (this.running.size >= this.maxRunning) return this.refuse(socket, id, op, "busy");
    const controller = new AbortController();
    const feeds: RunningCall["feeds"] = [];
    this.running.set(id, { controller, feeds });
    const detail = handler.summary?.(input) ?? null;
    try {
      const value = await handler.run(input, {
        signal: controller.signal,
        emit: (data) => this.send(socket, { type: "event", id, data }),
        onFeed: (listener) => feeds.push(listener),
      });
      if (controller.signal.aborted) throw new ExecutorRefused("cancelled");
      this.send(socket, { type: "done", id, value: value ?? null });
      await this.log.record({ op, outcome: "done", detail });
    } catch (error) {
      const refusal: ExecutorRefusal = controller.signal.aborted
        ? "cancelled"
        : error instanceof ExecutorRefused
          ? error.refusal
          : "failed";
      await this.refuse(socket, id, op, refusal, detail);
    } finally {
      this.running.delete(id);
    }
  }

  private async refuse(
    socket: WebSocket,
    id: string,
    op: string,
    refusal: ExecutorRefusal,
    detail: string | null = null,
  ): Promise<void> {
    this.send(socket, { type: "refused", id, refusal });
    await this.log.record({ op, outcome: refusal, detail });
  }

  private send(socket: WebSocket, message: ExecutorDesktopMessage): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(message));
  }
}

export function executorClientRoutes(client: ExecutorClient, log: ExecutorLog, folders: ExecutorFolders): Hono {
  const app = new Hono();
  app.get("/folders", async (c) => c.json({ folders: await folders.list() }));
  app.post("/folders", async (c) => {
    const body = await parseJson(c, AddExecutorFolderBody);
    try {
      return c.json({ folder: await folders.add(body.path) }, 201);
    } catch (error) {
      if (error instanceof ExecutorFolderError) throw new HTTPException(400, { message: error.code });
      throw error;
    }
  });
  app.delete("/folders/:id", async (c) => {
    await folders.remove(c.req.param("id"));
    return c.json({ ok: true });
  });
  app.get("/", (c) => c.json({ executor: client.status() }));
  app.put("/", async (c) => {
    const body = await parseJson(c, ExecutorSettingsBody);
    return c.json({ executor: await client.setEnabled(body.enabled) });
  });
  app.get("/log", async (c) => {
    const limit = Number(c.req.query("limit") ?? 200);
    return c.json({ entries: await log.list(Number.isInteger(limit) ? limit : 200) });
  });
  return app;
}
