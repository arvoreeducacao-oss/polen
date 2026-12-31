import { request as httpRequest, type IncomingMessage, type RequestOptions, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { identityHeaderValue, IdentityVerifier, requestTarget } from "@polen/identity";
import { callSlot, isSlotNonce, slotNonceHeader, slotProof, slotProofHeader } from "@polen/identity/handover";
import {
  slotPathPrefix,
  slotResumePath,
  slotSettledPath,
  slotStatePath,
  slotTakeOverPath,
  slotYieldPath,
  SlotYield,
  workbenchOutdated,
  type SlotName,
  type SlotPhase,
  type SlotState,
} from "@polen/shared/handover";
import type { EngineProcess } from "./engine-process.ts";
import type { SlotLedgerFile } from "./ledger.ts";

export type DoorTimes = {
  retryMs: number;
  drainMs: number;
  openMs: number;
  takeMs: number;
  holdMs: number;
  relayMs: number;
};

export const doorTimes: DoorTimes = {
  retryMs: 1_000,
  drainMs: 5_000,
  openMs: 20_000,
  takeMs: 30_000,
  holdMs: 45_000,
  relayMs: 15_000,
};

const controlTimeoutMs = 15_000;
const settledAttempts = 5;
const connectRetryMs = 150;
const relayedHeader = "x-polen-slot-relayed";
const maxRelays = 3;
const hopByHop = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade"]);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Target = { socketPath: string } | { host: string; port: number };

type OpenStream = { end: () => void };

export class EngineDoor {
  private readonly slot: SlotName;
  private readonly peer: { host: string; port: number };
  private readonly key: Buffer;
  private readonly computer: string;
  private readonly engine: EngineProcess;
  private readonly ledger: SlotLedgerFile;
  private readonly times: DoorTimes;
  private readonly log: (line: string) => void;
  private readonly lost: () => void;
  private readonly verifier: IdentityVerifier;
  private readonly working = new Set<object>();
  private readonly streams = new Set<OpenStream>();
  private readonly drainWaiters = new Set<() => void>();
  private readonly startedAt = new Date().toISOString();
  private since = this.startedAt;
  private phase: SlotPhase = "starting";
  private waitingFor: string[] = [];
  private failure: string | null = null;
  private held: Promise<void> | null = null;
  private letGo: () => void = () => undefined;
  private takeTimer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(options: {
    slot: SlotName;
    peer: { host: string; port: number };
    key: Buffer;
    computer: string;
    engine: EngineProcess;
    ledger: SlotLedgerFile;
    times?: Partial<DoorTimes>;
    log?: (line: string) => void;
    onLost?: () => void;
  }) {
    this.slot = options.slot;
    this.peer = options.peer;
    this.key = options.key;
    this.computer = options.computer;
    this.engine = options.engine;
    this.ledger = options.ledger;
    this.times = { ...doorTimes, ...options.times };
    this.log = options.log ?? ((line) => process.stdout.write(`${line}\n`));
    this.lost = options.onLost ?? (() => undefined);
    this.verifier = new IdentityVerifier({ key: options.key, computer: options.computer });
    this.engine.onLost(() => this.engineLost());
  }

  state(): SlotState {
    return {
      slot: this.slot,
      phase: this.phase,
      owner: this.ledger.owner(),
      waitingFor: this.waitingFor,
      failure: this.failure,
      startedAt: this.startedAt,
      since: this.since,
    };
  }

  async start(): Promise<void> {
    if (this.ledger.owner() !== this.slot) {
      this.phase = "relaying";
      return;
    }
    this.hold();
    await this.engine.open({ resumed: false });
    this.become("active");
    this.release();
  }

  async takeOver(): Promise<void> {
    if (this.phase !== "relaying") return;
    this.become("waiting");
    this.failure = null;
    let taking = false;
    try {
      const loaded = await this.engine.load();
      if (!loaded.workbench) throw new Error(workbenchOutdated);
      await this.untilPeerYields();
      taking = true;
      this.become("taking");
      this.hold();
      await this.openWithin(this.times.openMs);
      this.ledger.write(this.slot);
      this.become("active");
      this.release();
      this.log(`Slot ${this.slot} took over`);
      await this.tellSettled();
    } catch (error) {
      if (this.closed) return;
      this.failure = error instanceof Error ? error.message.slice(0, 200) : "unknown";
      this.log(`Slot ${this.slot} did not take over: ${this.failure}`);
      await this.engine.stop();
      if (taking) await this.callPeer("POST", slotResumePath);
      this.become("relaying");
      this.release();
    }
  }

  async yield(): Promise<SlotYield> {
    if (this.phase !== "active") return { yielded: false, busy: [this.phase] };
    const busy = await this.engine.busy();
    if (busy.length > 0) return { yielded: false, busy };
    if (this.phase !== "active") return { yielded: false, busy: [this.phase] };
    this.become("yielding");
    this.hold();
    const left = (await this.drained()) ? await this.engine.closeWhenIdle() : ["request"];
    if (left.length > 0) {
      this.become("active");
      this.release();
      return { yielded: false, busy: left };
    }
    this.endStreams();
    this.become("yielded");
    this.takeTimer = setTimeout(() => void this.resume(), this.times.takeMs);
    return { yielded: true, busy: [] };
  }

  settled(): void {
    if (this.phase !== "yielded") return;
    this.stopTakeTimer();
    this.become("relaying");
    this.release();
  }

  async resume(): Promise<void> {
    if (this.phase !== "yielded") return;
    this.stopTakeTimer();
    if (this.ledger.owner() !== this.slot) {
      this.become("relaying");
      this.release();
      return;
    }
    this.become("taking");
    try {
      await this.openWithin(this.times.openMs);
    } catch {
      this.log(`Slot ${this.slot} could not go on with its engine`);
      this.lost();
      return;
    }
    this.become("active");
    this.release();
    this.log(`Slot ${this.slot} went on with its engine`);
  }

  async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if ((request.url ?? "").startsWith(slotPathPrefix)) return this.control(request, response);
    if (!(await this.passes())) {
      if (!response.destroyed) this.unavailable(response);
      return;
    }
    if (response.destroyed) return;
    if (this.phase !== "active" && this.relays(request) >= maxRelays) {
      this.unavailable(response);
      return;
    }
    this.forward(request, response);
  }

  async upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on("error", () => socket.destroy());
    if ((request.url ?? "").startsWith(slotPathPrefix) || !(await this.passes()) || socket.destroyed) {
      socket.destroy();
      return;
    }
    const upstream = httpRequest(this.requestFor(request));
    const stream: OpenStream = { end: () => socket.end() };
    upstream.on("upgrade", (answer, upstreamSocket, upstreamHead) => {
      this.streams.add(stream);
      const lines = [`HTTP/1.1 101 ${answer.statusMessage ?? "Switching Protocols"}`];
      for (let index = 0; index < answer.rawHeaders.length; index += 2)
        lines.push(`${answer.rawHeaders[index]}: ${answer.rawHeaders[index + 1]}`);
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (upstreamHead.length > 0) socket.write(upstreamHead);
      if (head.length > 0) upstreamSocket.write(head);
      upstreamSocket.on("error", () => socket.destroy());
      upstreamSocket.on("close", () => socket.destroy());
      socket.on("close", () => {
        this.streams.delete(stream);
        upstreamSocket.destroy();
      });
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);
    });
    upstream.on("response", (answer) => {
      answer.resume();
      socket.end(`HTTP/1.1 ${answer.statusCode ?? 502} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    });
    upstream.on("error", () => socket.destroy());
    upstream.end();
  }

  async close(): Promise<void> {
    this.closed = true;
    this.stopTakeTimer();
    await this.engine.stop();
  }

  private become(phase: SlotPhase): void {
    this.phase = phase;
    this.since = new Date().toISOString();
    if (phase !== "waiting") this.waitingFor = [];
  }

  private hold(): void {
    if (this.held) return;
    this.held = new Promise((resolve) => (this.letGo = resolve));
  }

  private release(): void {
    this.held = null;
    this.letGo();
  }

  private async passes(): Promise<boolean> {
    const until = Date.now() + this.times.holdMs;
    while (this.held || this.phase === "starting") {
      const left = until - Date.now();
      if (left <= 0 || this.closed) return false;
      await Promise.race([this.held ?? sleep(connectRetryMs), sleep(left)]);
    }
    return true;
  }

  private stopTakeTimer(): void {
    if (this.takeTimer) clearTimeout(this.takeTimer);
    this.takeTimer = null;
  }

  private engineLost(): void {
    if (this.closed) return;
    if (this.phase === "waiting" || this.phase === "taking") return;
    this.log(`Slot ${this.slot} lost its engine`);
    this.lost();
  }

  private async openWithin(limitMs: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("engine_open_timeout")), limitMs);
    });
    try {
      await Promise.race([this.engine.open({ resumed: true }), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async untilPeerYields(): Promise<void> {
    while (!this.closed) {
      const answer = await this.callPeer("POST", slotYieldPath);
      const parsed = SlotYield.safeParse(answer?.body);
      if (parsed.success && parsed.data.yielded) return;
      this.waitingFor = parsed.success ? parsed.data.busy : ["unreachable"];
      await sleep(this.times.retryMs);
    }
    throw new Error("closed");
  }

  private async tellSettled(): Promise<void> {
    for (let attempt = 0; attempt < settledAttempts; attempt += 1) {
      if ((await this.callPeer("POST", slotSettledPath))?.status === 200) return;
      await sleep(this.times.retryMs);
    }
  }

  private callPeer(method: "GET" | "POST", path: string) {
    return callSlot({
      origin: `http://${this.peer.host}:${this.peer.port}`,
      method,
      path,
      key: this.key,
      computer: this.computer,
      timeoutMs: controlTimeoutMs,
    });
  }

  private async drained(): Promise<boolean> {
    if (this.working.size === 0) return true;
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.drainWaiters.delete(done);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.drainWaiters.delete(done);
        resolve(false);
      }, this.times.drainMs);
      this.drainWaiters.add(done);
    });
  }

  private finished(work: object): void {
    this.working.delete(work);
    if (this.working.size === 0) for (const waiter of [...this.drainWaiters]) waiter();
  }

  private endStreams(): void {
    for (const stream of [...this.streams]) stream.end();
    this.streams.clear();
  }

  private target(): Target {
    return this.phase === "active" ? { socketPath: this.engine.socketPath } : this.peer;
  }

  private relays(request: IncomingMessage): number {
    const count = Number(request.headers[relayedHeader] ?? 0);
    return Number.isInteger(count) && count > 0 ? count : 0;
  }

  private requestFor(request: IncomingMessage): RequestOptions {
    const headers =
      this.phase === "active"
        ? request.headers
        : { ...request.headers, [relayedHeader]: String(this.relays(request) + 1) };
    return { ...this.target(), method: request.method, path: request.url, headers, agent: false };
  }

  private forward(request: IncomingMessage, response: ServerResponse): void {
    const work = {};
    this.working.add(work);
    const until = Date.now() + this.times.relayMs;
    const attempt = () => {
      let connected = false;
      const upstream = httpRequest(this.requestFor(request));
      upstream.on("socket", (socket) => {
        const send = () => {
          connected = true;
          request.pipe(upstream);
        };
        if (socket.connecting) socket.once("connect", send);
        else send();
      });
      upstream.on("response", (answer) => {
        const headers = Object.fromEntries(
          Object.entries(answer.headers).filter(([name, value]) => value !== undefined && !hopByHop.has(name)),
        );
        response.writeHead(answer.statusCode ?? 502, headers);
        if (String(answer.headers["content-type"] ?? "").startsWith("text/event-stream")) {
          const stream: OpenStream = { end: () => response.end() };
          this.streams.add(stream);
          response.on("close", () => this.streams.delete(stream));
          response.flushHeaders();
          request.socket.setNoDelay(true);
          this.finished(work);
          answer.on("error", () => response.end());
        } else {
          answer.on("error", () => response.destroy());
        }
        answer.pipe(response);
      });
      upstream.on("error", () => {
        if (response.headersSent || response.destroyed) {
          response.destroy();
          return;
        }
        if (connected || Date.now() > until) {
          this.unavailable(response);
          return;
        }
        setTimeout(attempt, connectRetryMs);
      });
      response.once("close", () => upstream.destroy());
    };
    response.on("close", () => this.finished(work));
    attempt();
  }

  private unavailable(response: ServerResponse): void {
    response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store", "retry-after": "1" });
    response.end(JSON.stringify({ error: "computer_unavailable" }));
  }

  private async control(request: IncomingMessage, response: ServerResponse): Promise<void> {
    request.resume();
    const target = requestTarget(request.url ?? "/");
    const method = request.method ?? "GET";
    const nonce = request.headers[slotNonceHeader];
    const verified = this.verifier.verify({
      method,
      target,
      header: identityHeaderValue((name) => request.headers[name]),
    });
    if (!verified.ok || !isSlotNonce(nonce)) {
      response.writeHead(404, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify({ error: "not_found" }));
      return;
    }
    const answer = await this.answerControl(method, target);
    const body = JSON.stringify(answer.body);
    response.writeHead(answer.status, {
      "content-type": "application/json",
      "cache-control": "no-store",
      [slotProofHeader]: slotProof({ key: this.key, nonce, status: answer.status, body }),
    });
    response.end(body);
  }

  private async answerControl(method: string, target: string): Promise<{ status: number; body: unknown }> {
    if (method === "GET" && target === slotStatePath) return { status: 200, body: this.state() };
    if (method !== "POST") return { status: 404, body: { error: "not_found" } };
    if (target === slotTakeOverPath) {
      void this.takeOver();
      return { status: 202, body: this.state() };
    }
    if (target === slotYieldPath) return { status: 200, body: await this.yield() };
    if (target === slotSettledPath) {
      this.settled();
      return { status: 200, body: this.state() };
    }
    if (target === slotResumePath) {
      void this.resume();
      return { status: 200, body: this.state() };
    }
    return { status: 404, body: { error: "not_found" } };
  }
}
