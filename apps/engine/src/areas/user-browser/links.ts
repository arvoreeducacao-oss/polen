import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import { z } from "zod";
import { newId } from "../../ids.ts";
import {
  CanopyUnavailable,
  textOf,
  type CanopyApi,
  type CanopyCallResult,
  type CanopyTab,
  type CanopyTool,
} from "./canopy-client.ts";

export const browserLinkSocketPath = "/api/user-browser/link";
export const browserLinkProtocol = "canopy-link/v1";

export const browserLinkCloseCodes = {
  helloMissing: 4408,
  replaced: 4409,
} as const;

const maxMessageBytes = 16 * 1024 * 1024;

const Arrival = z.object({
  device: z.string().regex(/^brw_[a-z0-9]{16}$/),
  name: z.string().min(1).max(60),
});

const ListedTool = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  description: z.string().max(8000).default(""),
  inputSchema: z.record(z.string(), z.unknown()),
});

const BrowserLabel = z
  .string()
  .max(80)
  .regex(/^[\p{L}\p{N} ._()/-]*$/u)
  .nullish()
  .catch(null);

const Message = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("hello"),
    protocol: z.literal(browserLinkProtocol),
    browser: BrowserLabel,
    tools: z.array(ListedTool).max(64),
  }),
  z.object({
    t: z.literal("result"),
    id: z.string().max(64),
    content: z.unknown(),
    isError: z.boolean().default(false),
  }),
  z.object({ t: z.literal("pong") }),
]);

const Tab = z.object({ id: z.string(), url: z.string().default(""), title: z.string().default("") });
const EvalAnswer = z.object({ result: z.unknown() });

export type ConnectedBrowser = { id: string; name: string; browser: string | null; connectedAt: string };

type PendingCall = { done: (result: CanopyCallResult) => void; fail: (error: Error) => void };

type Link = ConnectedBrowser & {
  socket: WebSocket;
  tools: CanopyTool[] | null;
  alive: boolean;
  calls: Map<string, PendingCall>;
};

function parsedText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export class BrowserLinks {
  private readonly links = new Map<string, Link>();
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: maxMessageBytes });
  private readonly heartbeat: NodeJS.Timeout;
  private readonly helloTimeoutMs: number;
  private readonly callTimeoutMs: number;
  private readonly now: () => Date;

  constructor(
    options: { helloTimeoutMs?: number; heartbeatMs?: number; callTimeoutMs?: number; now?: () => Date } = {},
  ) {
    this.helloTimeoutMs = options.helloTimeoutMs ?? 10_000;
    this.callTimeoutMs = options.callTimeoutMs ?? 120_000;
    this.now = options.now ?? (() => new Date());
    this.heartbeat = setInterval(() => this.beat(), options.heartbeatMs ?? 25_000);
    this.heartbeat.unref();
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = new URL(request.url ?? "/", "http://engine.invalid");
    if (url.pathname !== browserLinkSocketPath) return false;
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

  connected(): ConnectedBrowser[] {
    return [...this.links.values()]
      .filter((link) => link.tools !== null)
      .map(({ id, name, browser, connectedAt }) => ({ id, name, browser, connectedAt }));
  }

  latest(): (ConnectedBrowser & { tools: CanopyTool[] }) | null {
    const link = this.ready();
    if (!link?.tools) return null;
    return { id: link.id, name: link.name, browser: link.browser, connectedAt: link.connectedAt, tools: link.tools };
  }

  api(): CanopyApi {
    return {
      tools: async () => {
        const latest = this.latest();
        if (!latest) throw new CanopyUnavailable();
        return latest.tools;
      },
      call: (session, name, args, signal) => this.call(session, name, args, signal),
      tabs: async (session) => {
        const result = await this.call(session, "browser_tabs", { session }, AbortSignal.timeout(this.callTimeoutMs));
        if (result.isError) throw new Error("browser_link_tabs_failed");
        const tabs = z.array(Tab).safeParse(parsedText(result.text));
        return tabs.success ? tabs.data : ([] as CanopyTab[]);
      },
      evaluate: async (tab, expression) => {
        const result = await this.call(
          null,
          "browser_eval",
          { tab, code: expression },
          AbortSignal.timeout(this.callTimeoutMs),
        );
        if (result.isError) throw new Error("browser_link_eval_failed");
        const answer = EvalAnswer.safeParse(parsedText(result.text));
        return answer.success ? answer.data.result : null;
      },
    };
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const link of [...this.links.values()]) this.drop(link, 1001);
    this.server.close();
  }

  private ready(): Link | null {
    let latest: Link | null = null;
    for (const link of this.links.values()) {
      if (link.tools && (!latest || link.connectedAt >= latest.connectedAt)) latest = link;
    }
    return latest;
  }

  private call(
    session: string | null,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<CanopyCallResult> {
    const link = this.ready();
    if (!link) return Promise.reject(new CanopyUnavailable());
    if (signal.aborted) return Promise.reject(new Error("browser_link_aborted"));
    const id = newId("call");
    return new Promise<CanopyCallResult>((resolve, reject) => {
      const settle = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        link.calls.delete(id);
      };
      const onAbort = () => {
        settle();
        reject(new Error("browser_link_aborted"));
      };
      const timer = setTimeout(() => {
        settle();
        reject(new Error("browser_link_timed_out"));
      }, this.callTimeoutMs);
      signal.addEventListener("abort", onAbort, { once: true });
      link.calls.set(id, {
        done: (result) => {
          settle();
          resolve(result);
        },
        fail: (error) => {
          settle();
          reject(error);
        },
      });
      link.socket.send(JSON.stringify({ t: "call", id, tool: name, args, ...(session ? { session } : {}) }));
    });
  }

  private attach(socket: WebSocket, id: string, name: string): void {
    const previous = this.links.get(id);
    if (previous) this.drop(previous, browserLinkCloseCodes.replaced);
    const link: Link = {
      id,
      name,
      browser: null,
      connectedAt: this.now().toISOString(),
      socket,
      tools: null,
      alive: true,
      calls: new Map(),
    };
    this.links.set(id, link);
    const helloTimer = setTimeout(() => {
      if (!link.tools) this.drop(link, browserLinkCloseCodes.helloMissing);
    }, this.helloTimeoutMs);
    helloTimer.unref();
    socket.on("message", (data) => {
      link.alive = true;
      this.receive(link, data);
    });
    socket.on("close", () => {
      clearTimeout(helloTimer);
      this.forget(link);
    });
    socket.on("error", () => socket.terminate());
  }

  private receive(link: Link, data: RawData): void {
    const parsed = Message.safeParse(parsedText(String(data)));
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.t === "hello") {
      link.tools = message.tools;
      link.browser = message.browser ?? null;
      return;
    }
    if (message.t === "result") {
      link.calls.get(message.id)?.done({ text: textOf(message.content), isError: message.isError });
    }
  }

  private beat(): void {
    for (const link of [...this.links.values()]) {
      if (!link.alive) {
        link.socket.terminate();
        this.forget(link);
        continue;
      }
      link.alive = false;
      link.socket.send(JSON.stringify({ t: "ping" }));
    }
  }

  private drop(link: Link, code: number): void {
    link.socket.close(code);
    this.forget(link);
  }

  private forget(link: Link): void {
    if (this.links.get(link.id) === link) this.links.delete(link.id);
    for (const call of [...link.calls.values()]) call.fail(new CanopyUnavailable());
  }
}
