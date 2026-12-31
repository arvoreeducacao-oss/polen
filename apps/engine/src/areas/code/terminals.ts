import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { TerminalClientMessage, stripAnsi, type TerminalInfo, type TerminalKind } from "@polen/shared";
import { newSecretToken } from "../../ids.ts";
import {
  loadPty,
  localProcesses,
  type CommandConsent,
  type ProcessHost,
  type PtyProcess,
} from "../../workspace-host/index.ts";
import { findLocalUrls, type AgentConsole } from "./agent-console.ts";
import { agentEnv } from "./workspace.ts";

const bufferLimit = 300_000;
const terminalsPerSession = 8;
const ticketLifetimeMs = 60_000;
const quietTerminalMs = 10 * 60_000;
export const terminalSocketPath = "/api/code/terminal-socket";

export { loadPty };

type Terminal = {
  id: string;
  sessionId: string;
  kind: TerminalKind;
  title: string;
  command: string | null;
  consent: CommandConsent;
  pty: PtyProcess | null;
  starting: Promise<void> | null;
  buffer: string;
  partialLine: string;
  sockets: Set<WebSocket>;
  exitCode: number | null;
  exited: boolean;
  url: string | null;
  urlWaiters: ((url: string) => void)[];
  usedAt: number;
};

type Ticket = { hash: Buffer; sessionId: string; terminalId: string; expiresAt: number };

function hash(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function shellFor(env: NodeJS.ProcessEnv): string {
  if (process.platform === "win32") return env.COMSPEC ?? "cmd.exe";
  return env.SHELL && existsSync(env.SHELL) ? env.SHELL : "/bin/sh";
}

function commandInvocation(env: NodeJS.ProcessEnv, command: string): { file: string; args: string[] } {
  return process.platform === "win32"
    ? { file: shellFor(env), args: ["/d", "/s", "/c", command] }
    : { file: "/bin/sh", args: ["-c", command] };
}

export async function checkTerminal(timeoutMs = 15_000): Promise<boolean> {
  const pty = await loadPty();
  if (!pty) return false;
  const marker = "polen-terminal-ready";
  const env = agentEnv();
  const { file, args } = commandInvocation(env, `echo ${marker}`);
  let instance: PtyProcess;
  try {
    instance = pty.spawn(file, args, { name: "xterm-256color", cols: 80, rows: 24, cwd: tmpdir(), env });
  } catch {
    return false;
  }
  return new Promise((resolve) => {
    let output = "";
    const timer = setTimeout(() => {
      instance.kill();
      resolve(false);
    }, timeoutMs);
    instance.onData((data) => {
      output += data;
      if (!output.includes(marker)) return;
      clearTimeout(timer);
      resolve(true);
    });
    instance.onExit(() => {
      clearTimeout(timer);
      resolve(output.includes(marker));
    });
  });
}

export class TerminalManager {
  private readonly agentConsole: AgentConsole;
  private readonly workPath: (sessionId: string) => Promise<string | null>;
  private readonly env: () => NodeJS.ProcessEnv;
  private readonly host: ProcessHost;
  private readonly shell: string | null;
  private readonly within: ((root: string) => ProcessHost) | null;
  private readonly processes: ((sessionId: string, cwd: string) => Promise<ProcessHost>) | null;
  private readonly allowedOrigins: () => string[];
  private readonly sessions = new Map<string, Map<string, Terminal>>();
  private readonly tickets = new Map<string, Ticket>();
  private readonly previews = new Map<string, Set<string>>();
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: 1_000_000 });
  private readonly unsubscribe: (() => void)[] = [];
  private counter = 0;

  constructor(options: {
    console: AgentConsole;
    workPath: (sessionId: string) => Promise<string | null>;
    env: () => NodeJS.ProcessEnv;
    allowedOrigins: () => string[];
    host?: ProcessHost;
    within?: (root: string) => ProcessHost;
    processes?: (sessionId: string, cwd: string) => Promise<ProcessHost>;
    shell?: string;
  }) {
    this.agentConsole = options.console;
    this.workPath = options.workPath;
    this.env = options.env;
    this.host = options.host ?? localProcesses;
    this.shell = options.shell ?? null;
    this.within = options.within ?? null;
    this.processes = options.processes ?? null;
    this.allowedOrigins = options.allowedOrigins;
    this.unsubscribe.push(
      this.agentConsole.subscribeAll((sessionId, text) => this.fromAgent(sessionId, text)),
      this.agentConsole.onUrl((sessionId, url) => this.addPreview(sessionId, url)),
    );
  }

  inUse(now = Date.now()): boolean {
    for (const terminals of this.sessions.values()) {
      for (const terminal of terminals.values()) {
        if (terminal.starting) return true;
        if (!terminal.pty || terminal.exited) continue;
        if (terminal.kind === "dev_server" || terminal.sockets.size > 0) return true;
        if (now - terminal.usedAt < quietTerminalMs) return true;
      }
    }
    return false;
  }

  available(): Promise<boolean> {
    return this.host.ptyAvailable();
  }

  list(sessionId: string): TerminalInfo[] {
    this.agentTerminal(sessionId);
    return [...(this.sessions.get(sessionId)?.values() ?? [])].map((terminal) => this.describe(terminal));
  }

  previewUrls(sessionId: string): string[] {
    return [...(this.previews.get(sessionId) ?? [])];
  }

  async createShell(sessionId: string): Promise<TerminalInfo> {
    const terminal = this.add(sessionId, "shell", null, "person");
    await this.start(terminal);
    return this.describe(terminal);
  }

  async startDevServer(sessionId: string, command: string, consent: CommandConsent = "mode"): Promise<TerminalInfo> {
    const terminal = this.add(sessionId, "dev_server", command, consent);
    await this.start(terminal);
    return this.describe(terminal);
  }

  waitForUrl(sessionId: string, terminalId: string, timeoutMs: number): Promise<string | null> {
    const terminal = this.sessions.get(sessionId)?.get(terminalId);
    if (!terminal) return Promise.resolve(null);
    if (terminal.url) return Promise.resolve(terminal.url);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);
      terminal.urlWaiters.push((url) => {
        clearTimeout(timer);
        resolve(url);
      });
    });
  }

  recentOutput(sessionId: string, terminalId: string | null, characters: number): string {
    const terminals = [...(this.sessions.get(sessionId)?.values() ?? [])].filter((terminal) =>
      terminalId ? terminal.id === terminalId : terminal.kind !== "agent" || terminal.pty !== null,
    );
    return terminals
      .map((terminal) => `── ${terminal.title} ──\n${stripAnsi(terminal.buffer).replace(/\r/g, "").slice(-characters)}`)
      .join("\n\n");
  }

  kill(sessionId: string, terminalId: string): boolean {
    const terminal = this.sessions.get(sessionId)?.get(terminalId);
    if (!terminal || terminal.kind === "agent") return false;
    terminal.pty?.kill();
    for (const socket of terminal.sockets) socket.close();
    this.sessions.get(sessionId)?.delete(terminalId);
    return true;
  }

  issueTicket(sessionId: string, terminalId: string): string | null {
    if (terminalId !== "agent" && !this.sessions.get(sessionId)?.has(terminalId)) return null;
    const value = newSecretToken();
    const id = value.slice(0, 12);
    this.tickets.set(id, { hash: hash(value), sessionId, terminalId, expiresAt: Date.now() + ticketLifetimeMs });
    return value;
  }

  private redeem(value: string): Ticket | null {
    const ticket = this.tickets.get(value.slice(0, 12));
    if (!ticket) return null;
    this.tickets.delete(value.slice(0, 12));
    const presented = hash(value);
    if (Date.now() > ticket.expiresAt || !timingSafeEqual(presented, ticket.hash)) return null;
    return ticket;
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== terminalSocketPath) return false;
    const refuse = (status: string) => {
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    const origin = request.headers.origin;
    if (!origin || !this.allowedOrigins().includes(origin)) {
      refuse("403 Forbidden");
      return true;
    }
    const ticket = this.redeem(url.searchParams.get("ticket") ?? "");
    if (!ticket) {
      refuse("401 Unauthorized");
      return true;
    }
    this.server.handleUpgrade(request, socket, head, (ws) => {
      void this.connect(ticket.sessionId, ticket.terminalId, ws);
    });
    return true;
  }

  forget(sessionId: string): void {
    for (const terminal of this.sessions.get(sessionId)?.values() ?? []) {
      terminal.pty?.kill();
      for (const socket of terminal.sockets) socket.close();
    }
    this.sessions.delete(sessionId);
    this.previews.delete(sessionId);
  }

  close(): void {
    for (const stop of this.unsubscribe) stop();
    for (const sessionId of [...this.sessions.keys()]) this.forget(sessionId);
    this.server.close();
  }

  private describe(terminal: Terminal): TerminalInfo {
    return {
      id: terminal.id,
      kind: terminal.kind,
      title: terminal.title,
      command: terminal.command,
      running: terminal.pty !== null && !terminal.exited,
      exitCode: terminal.exitCode,
      url: terminal.url,
    };
  }

  private agentTerminal(sessionId: string): Terminal {
    let terminals = this.sessions.get(sessionId);
    if (!terminals) {
      terminals = new Map();
      this.sessions.set(sessionId, terminals);
    }
    let agent = terminals.get("agent");
    if (!agent) {
      agent = this.record(sessionId, "agent", "agent", "agent", null, "mode");
      agent.buffer = this.agentConsole.history(sessionId);
      terminals.set("agent", agent);
    }
    return agent;
  }

  private record(
    sessionId: string,
    id: string,
    kind: TerminalKind,
    title: string,
    command: string | null,
    consent: CommandConsent,
  ): Terminal {
    return {
      id,
      sessionId,
      consent,
      kind,
      title,
      command,
      pty: null,
      starting: null,
      buffer: "",
      partialLine: "",
      sockets: new Set(),
      exitCode: null,
      exited: false,
      url: null,
      urlWaiters: [],
      usedAt: Date.now(),
    };
  }

  private add(sessionId: string, kind: TerminalKind, command: string | null, consent: CommandConsent): Terminal {
    this.agentTerminal(sessionId);
    const terminals = this.sessions.get(sessionId) as Map<string, Terminal>;
    if (terminals.size >= terminalsPerSession) {
      const oldest = [...terminals.values()].find((terminal) => terminal.kind !== "agent" && terminal.exited);
      if (oldest) terminals.delete(oldest.id);
      else throw new Error("too_many_terminals");
    }
    this.counter += 1;
    const id = `t${this.counter}`;
    const shells = [...terminals.values()].filter((terminal) => terminal.kind === kind).length + 1;
    const title = kind === "dev_server" ? "dev server" : `shell ${shells}`;
    const terminal = this.record(sessionId, id, kind, title, command, consent);
    terminals.set(id, terminal);
    return terminal;
  }

  private async start(terminal: Terminal): Promise<void> {
    if (terminal.pty || terminal.starting) return terminal.starting ?? undefined;
    terminal.starting = (async () => {
      const cwd = await this.workPath(terminal.sessionId);
      if (!cwd) throw new Error("terminal_unavailable");
      const env = { ...this.env(), TERM: "xterm-256color", COLORTERM: "truecolor" };
      const { file, args } =
        terminal.kind === "dev_server" && terminal.command
          ? commandInvocation(env, terminal.command)
          : { file: this.shell ?? shellFor(env), args: [] };
      const host = this.processes
        ? await this.processes(terminal.sessionId, cwd)
        : this.within
          ? this.within(cwd)
          : this.host;
      const instance = await host.spawnPty({ file, args, cwd, env, cols: 100, rows: 30, consent: terminal.consent });
      terminal.pty = instance;
      terminal.exited = false;
      instance.onData((data) => this.fromPty(terminal, data));
      instance.onExit(({ exitCode }) => {
        terminal.exited = true;
        terminal.exitCode = exitCode;
        terminal.pty = null;
        this.broadcast(terminal, JSON.stringify({ type: "exit", code: exitCode }));
      });
    })();
    try {
      await terminal.starting;
    } finally {
      terminal.starting = null;
    }
  }

  private async connect(sessionId: string, terminalId: string, ws: WebSocket): Promise<void> {
    const terminal =
      terminalId === "agent" ? this.agentTerminal(sessionId) : this.sessions.get(sessionId)?.get(terminalId);
    if (!terminal) {
      ws.close(1008);
      return;
    }
    terminal.sockets.add(ws);
    if (terminal.buffer) ws.send(JSON.stringify({ type: "output", data: terminal.buffer }));
    if (terminal.exited) ws.send(JSON.stringify({ type: "exit", code: terminal.exitCode }));
    ws.on("close", () => {
      terminal.usedAt = Date.now();
      terminal.sockets.delete(ws);
    });
    ws.on("message", (raw: Buffer) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }
      const message = TerminalClientMessage.safeParse(parsed);
      if (!message.success || !terminal.pty) return;
      if (message.data.type === "input") terminal.pty.write(message.data.data);
      else terminal.pty.resize(message.data.cols, message.data.rows);
    });
    if (!terminal.pty && !terminal.exited && terminal.kind !== "dev_server") {
      await this.start(terminal).catch(() => {
        ws.send(JSON.stringify({ type: "exit", code: null }));
      });
    }
  }

  private append(terminal: Terminal, data: string): void {
    const next = terminal.buffer + data;
    terminal.buffer = next.length > bufferLimit ? next.slice(next.length - bufferLimit) : next;
  }

  private fromPty(terminal: Terminal, data: string): void {
    terminal.usedAt = Date.now();
    this.append(terminal, data);
    const newline = data.lastIndexOf("\n");
    terminal.partialLine = newline >= 0 ? data.slice(newline + 1) : terminal.partialLine + data;
    if (terminal.partialLine.length > 2000) terminal.partialLine = terminal.partialLine.slice(-2000);
    this.broadcast(terminal, JSON.stringify({ type: "output", data }));
    if (terminal.kind === "dev_server") {
      for (const url of findLocalUrls(data)) {
        if (!terminal.url) {
          terminal.url = url;
          for (const waiter of terminal.urlWaiters.splice(0)) waiter(url);
        }
        this.addPreview(terminal.sessionId, url);
      }
    }
  }

  private fromAgent(sessionId: string, text: string): void {
    const terminal = this.agentTerminal(sessionId);
    if (!terminal.pty) {
      this.append(terminal, text);
      this.broadcast(terminal, JSON.stringify({ type: "output", data: text }));
      return;
    }
    const shown = `\r\u001b[2K${text}${text.endsWith("\n") ? "" : "\r\n"}${terminal.partialLine}`;
    this.append(terminal, shown);
    this.broadcast(terminal, JSON.stringify({ type: "output", data: shown }));
  }

  private addPreview(sessionId: string, url: string): void {
    let set = this.previews.get(sessionId);
    if (!set) {
      set = new Set();
      this.previews.set(sessionId, set);
    }
    set.add(url);
  }

  private broadcast(terminal: Terminal, message: string): void {
    for (const socket of terminal.sockets) {
      if (socket.readyState === socket.OPEN) socket.send(message);
    }
  }
}
