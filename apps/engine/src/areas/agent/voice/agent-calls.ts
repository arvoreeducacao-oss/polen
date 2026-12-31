import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { AgentCallArrival, agentCallEnginePath, agentCallStartMs } from "@polen/shared";
import { AgentCall, type AgentCallOptions } from "./agent-call.ts";
import { forgetOldest } from "./service.ts";

const maxMessageBytes = 256 * 1024;

function refuse(socket: Duplex, status: 400 | 410): void {
  const reason = status === 410 ? "Gone" : "Bad Request";
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export class AgentCalls {
  private readonly options: Omit<AgentCallOptions, "arrival" | "onOver">;
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: maxMessageBytes });
  private readonly live = new Map<string, AgentCall>();
  private readonly spent = new Set<string>();
  private readonly expected = new Map<string, { over: (answered: boolean) => void; timer: NodeJS.Timeout }>();

  constructor(options: Omit<AgentCallOptions, "arrival" | "onOver">) {
    this.options = options;
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = new URL(request.url ?? "/", "http://engine.invalid");
    if (url.pathname !== agentCallEnginePath) return false;
    const arrival = AgentCallArrival.safeParse(Object.fromEntries(url.searchParams));
    if (!arrival.success) {
      refuse(socket, 400);
      return true;
    }
    if (!this.live.has(arrival.data.call) && this.isPast(arrival.data)) {
      refuse(socket, 410);
      return true;
    }
    this.server.handleUpgrade(request, socket, head, (phone) => this.callOf(arrival.data).attach(phone));
    return true;
  }

  expect(call: string, forMs: number, over: (answered: boolean) => void): void {
    if (this.spent.has(call)) {
      over(true);
      return;
    }
    const timer = setTimeout(() => {
      this.expected.delete(call);
      over(false);
    }, forMs);
    this.expected.set(call, { over, timer });
  }

  busy(): boolean {
    return this.live.size > 0 || this.expected.size > 0;
  }

  close(): void {
    for (const { timer } of this.expected.values()) clearTimeout(timer);
    this.expected.clear();
    this.endAll();
    this.server.close();
  }

  private isPast({ call, at }: AgentCallArrival): boolean {
    return this.spent.has(call) || Date.now() - at > agentCallStartMs;
  }

  private callOf(arrival: AgentCallArrival): AgentCall {
    const going = this.live.get(arrival.call);
    if (going) return going;
    this.endAll();
    this.spent.add(arrival.call);
    forgetOldest(this.spent);
    this.answered(arrival.call);
    const call = new AgentCall({
      ...this.options,
      arrival,
      onOver: () => this.live.delete(arrival.call),
    });
    this.live.set(arrival.call, call);
    return call;
  }

  private answered(call: string): void {
    const expected = this.expected.get(call);
    if (!expected) return;
    this.expected.delete(call);
    clearTimeout(expected.timer);
    expected.over(true);
  }

  private endAll(): void {
    for (const call of [...this.live.values()]) call.end();
  }
}
