import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { Hono } from "hono";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import {
  ExecutorAskEvent,
  ExecutorDesktopMessage,
  executorMaxMessageBytes,
  executorProtocolVersion,
  oldestExecutorProtocol,
  type ExecutorCloudMessage,
  type ExecutorDesktop,
  type ExecutorFolder,
  type ExecutorOp,
  type ExecutorPlan,
  type ExecutorRefusal,
  type WaitingMac,
} from "@polen/shared";
import { newId } from "../ids.ts";

export const executorSocketPath = "/api/executor/desktop";

const Arrival = z.object({
  device: z.string().regex(/^dev_[a-z0-9]{16}$/),
  name: z.string().min(1).max(60),
});

export type ExecutorOutcome = { ok: true; value: unknown } | { ok: false; refusal: ExecutorRefusal };

export type ExecutorCallOptions = {
  signal?: AbortSignal;
  timeoutMs?: number | null;
  onEvent?: (data: unknown) => void;
  conversationId?: string;
};

export type ExecutorSession = {
  done: Promise<ExecutorOutcome>;
  feed: (data: unknown) => void;
  cancel: () => void;
};

type PendingCall = {
  finish: (outcome: ExecutorOutcome) => void;
  onEvent?: (data: unknown) => void;
  conversationId: string | null;
  asking: boolean;
  pause: () => void;
  resume: () => void;
};

export type WaitingListener = (conversationId: string, mac: WaitingMac | null) => void;

type Connection = {
  id: string;
  name: string;
  socket: WebSocket;
  version: number | null;
  connectedAt: string;
  alive: boolean;
  folders: ExecutorFolder[];
  plans: ExecutorPlan[];
  calls: Map<string, PendingCall>;
  asking: number;
};

export type ExecutorAnswer = (deviceId: string, input: unknown) => Promise<unknown>;

const maxAsksPerDesktop = 32;

export const closeCodes = {
  helloMissing: 4408,
  replaced: 4409,
  versionTooOld: 4426,
} as const;

export class ExecutorHub {
  private readonly connections = new Map<string, Connection>();
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: executorMaxMessageBytes });
  private readonly listeners = new Set<() => void>();
  private readonly waitingListeners = new Set<WaitingListener>();
  private readonly answers = new Map<string, ExecutorAnswer>();
  private readonly helloTimeoutMs: number;
  private readonly defaultTimeoutMs: number;
  private readonly maxCallsPerDesktop: number;
  private readonly heartbeat: NodeJS.Timeout;
  private readonly now: () => Date;

  constructor(
    options: {
      helloTimeoutMs?: number;
      heartbeatMs?: number;
      defaultTimeoutMs?: number;
      maxCallsPerDesktop?: number;
      now?: () => Date;
    } = {},
  ) {
    this.helloTimeoutMs = options.helloTimeoutMs ?? 10_000;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 120_000;
    this.maxCallsPerDesktop = options.maxCallsPerDesktop ?? 64;
    this.now = options.now ?? (() => new Date());
    this.heartbeat = setInterval(() => this.beat(), options.heartbeatMs ?? 30_000);
    this.heartbeat.unref();
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = new URL(request.url ?? "/", "http://engine.invalid");
    if (url.pathname !== executorSocketPath) return false;
    const arrival = Arrival.safeParse(Object.fromEntries(url.searchParams));
    if (!arrival.success) {
      socket.destroy();
      return true;
    }
    this.server.handleUpgrade(request, socket, head, (client) =>
      this.attach(client, arrival.data.device, arrival.data.name),
    );
    return true;
  }

  desktops(): ExecutorDesktop[] {
    const ready: ExecutorDesktop[] = [];
    for (const connection of this.connections.values()) {
      if (connection.version === null) continue;
      ready.push({
        id: connection.id,
        name: connection.name,
        version: connection.version,
        connectedAt: connection.connectedAt,
        folders: connection.folders,
        plans: connection.plans,
      });
    }
    return ready;
  }

  connected(deviceId: string): boolean {
    return this.connections.get(deviceId)?.version != null;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  call(deviceId: string, op: ExecutorOp, input: unknown, options: ExecutorCallOptions = {}): Promise<ExecutorOutcome> {
    return this.open(deviceId, op, input, options).done;
  }

  open(deviceId: string, op: ExecutorOp, input: unknown, options: ExecutorCallOptions = {}): ExecutorSession {
    const connection = this.connections.get(deviceId);
    const settled = (refusal: ExecutorRefusal): ExecutorSession => ({
      done: Promise.resolve({ ok: false, refusal }),
      feed: () => undefined,
      cancel: () => undefined,
    });
    if (!connection || connection.version === null || connection.socket.readyState !== WebSocket.OPEN) {
      return settled("gone");
    }
    if (connection.calls.size >= this.maxCallsPerDesktop) return settled("busy");
    const { signal } = options;
    if (signal?.aborted) return settled("cancelled");
    const id = newId("exc");
    let finish: (outcome: ExecutorOutcome) => void = () => undefined;
    const stopRemotely = () => this.send(connection, { type: "cancel", id });
    const cancel = () => {
      stopRemotely();
      finish({ ok: false, refusal: "cancelled" });
    };
    const done = new Promise<ExecutorOutcome>((resolve) => {
      const timeoutMs = options.timeoutMs === undefined ? this.defaultTimeoutMs : options.timeoutMs;
      const clock: { timer: NodeJS.Timeout | null } = { timer: null };
      const pause = () => {
        if (clock.timer) clearTimeout(clock.timer);
        clock.timer = null;
      };
      const resume = () => {
        pause();
        if (timeoutMs === null) return;
        clock.timer = setTimeout(() => {
          stopRemotely();
          finish({ ok: false, refusal: "timed_out" });
        }, timeoutMs);
      };
      const pending: PendingCall = {
        finish: (outcome) => finish(outcome),
        ...(options.onEvent ? { onEvent: options.onEvent } : {}),
        conversationId: options.conversationId ?? null,
        asking: false,
        pause,
        resume,
      };
      finish = (outcome) => {
        if (!connection.calls.has(id)) return;
        pause();
        signal?.removeEventListener("abort", cancel);
        connection.calls.delete(id);
        if (pending.asking) {
          pending.asking = false;
          this.waitingChanged(pending.conversationId);
        }
        resolve(outcome);
      };
      resume();
      connection.calls.set(id, pending);
      signal?.addEventListener("abort", cancel, { once: true });
      this.send(connection, { type: "call", id, op, input });
    });
    return {
      done,
      feed: (data) => {
        if (connection.calls.has(id)) this.send(connection, { type: "feed", id, data });
      },
      cancel,
    };
  }

  waitingIn(conversationId: string): WaitingMac | null {
    for (const connection of this.connections.values()) {
      for (const call of connection.calls.values()) {
        if (call.asking && call.conversationId === conversationId) return { id: connection.id, name: connection.name };
      }
    }
    return null;
  }

  onWaiting(listener: WaitingListener): () => void {
    this.waitingListeners.add(listener);
    return () => this.waitingListeners.delete(listener);
  }

  private waitingChanged(conversationId: string | null): void {
    if (!conversationId) return;
    const mac = this.waitingIn(conversationId);
    for (const listener of this.waitingListeners) listener(conversationId, mac);
  }

  answerWith(op: string, answer: ExecutorAnswer): void {
    this.answers.set(op, answer);
  }

  private async answer(connection: Connection, id: string, op: string, input: unknown): Promise<void> {
    const answer = this.answers.get(op);
    if (!answer) {
      this.send(connection, { type: "declined", id, refusal: "unsupported" });
      return;
    }
    if (connection.asking >= maxAsksPerDesktop) {
      this.send(connection, { type: "declined", id, refusal: "busy" });
      return;
    }
    connection.asking += 1;
    try {
      const value = await answer(connection.id, input);
      this.send(connection, { type: "answer", id, value: value ?? null });
    } catch {
      this.send(connection, { type: "declined", id, refusal: "failed" });
    } finally {
      connection.asking -= 1;
    }
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const connection of this.connections.values()) connection.socket.close();
    this.server.close();
  }

  private attach(socket: WebSocket, id: string, name: string): void {
    const connection: Connection = {
      id,
      name,
      socket,
      version: null,
      connectedAt: this.now().toISOString(),
      alive: true,
      folders: [],
      plans: [],
      calls: new Map(),
      asking: 0,
    };
    const helloTimer = setTimeout(() => {
      if (connection.version === null) socket.close(closeCodes.helloMissing, "hello_missing");
    }, this.helloTimeoutMs);
    socket.on("pong", () => {
      connection.alive = true;
    });
    socket.on("message", (raw: Buffer) => this.receive(connection, raw));
    socket.on("error", () => undefined);
    socket.on("close", () => {
      clearTimeout(helloTimer);
      for (const call of [...connection.calls.values()]) call.finish({ ok: false, refusal: "gone" });
      if (this.connections.get(id) === connection) {
        this.connections.delete(id);
        this.changed();
      }
    });
  }

  private receive(connection: Connection, raw: Buffer): void {
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw.toString("utf8"));
    } catch {
      return;
    }
    const parsed = ExecutorDesktopMessage.safeParse(decoded);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.type === "hello") {
      this.greet(connection, message.version);
      return;
    }
    if (connection.version === null) return;
    if (message.type === "folders" || message.type === "plans") {
      if (message.type === "folders") connection.folders = message.folders;
      else connection.plans = message.plans;
      if (this.connections.get(connection.id) === connection) this.changed();
      return;
    }
    if (message.type === "ask") {
      void this.answer(connection, message.id, message.op, message.input);
      return;
    }
    const call = connection.calls.get(message.id);
    if (!call) return;
    if (message.type === "event") {
      const asked = ExecutorAskEvent.safeParse(message.data);
      if (!asked.success) {
        call.onEvent?.(message.data);
        return;
      }
      const asking = asked.data.type === "mac_asking";
      if (asking === call.asking) return;
      call.asking = asking;
      if (asking) call.pause();
      else call.resume();
      this.waitingChanged(call.conversationId);
      return;
    }
    call.finish(message.type === "done" ? { ok: true, value: message.value } : { ok: false, refusal: message.refusal });
  }

  private greet(connection: Connection, offered: number): void {
    if (connection.version !== null) return;
    if (offered < oldestExecutorProtocol) {
      this.send(connection, { type: "goodbye", reason: "version_too_old" });
      connection.socket.close(closeCodes.versionTooOld, "version_too_old");
      return;
    }
    connection.version = Math.min(offered, executorProtocolVersion);
    const previous = this.connections.get(connection.id);
    this.connections.set(connection.id, connection);
    if (previous && previous !== connection) previous.socket.close(closeCodes.replaced, "replaced");
    this.send(connection, { type: "welcome", version: connection.version });
    this.changed();
  }

  private send(connection: Connection, message: ExecutorCloudMessage): void {
    if (connection.socket.readyState !== WebSocket.OPEN) return;
    connection.socket.send(JSON.stringify(message));
  }

  private beat(): void {
    for (const connection of this.connections.values()) {
      if (!connection.alive) {
        connection.socket.terminate();
        continue;
      }
      connection.alive = false;
      connection.socket.ping();
    }
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}

export function executorRoutes(hub: ExecutorHub): Hono {
  const app = new Hono();
  app.get("/desktops", (c) => c.json({ desktops: hub.desktops() }));
  return app;
}
