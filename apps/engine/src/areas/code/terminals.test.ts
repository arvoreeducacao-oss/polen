import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { ApprovalDecision } from "@polen/shared";
import type { ApprovalRequest, ApprovalService } from "../../approvals/service.ts";
import { localProcesses, type ProcessHost, type PtyRequest } from "../../workspace-host/index.ts";
import { AgentConsole } from "./agent-console.ts";
import { CodeGate } from "./gate.ts";
import { terminalTools } from "./terminal-tools.ts";
import { TerminalManager, checkTerminal, loadPty, terminalSocketPath } from "./terminals.ts";

const ptyReady = (await loadPty()) !== null;
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup(host?: ProcessHost) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "polen-term-")));
  const agentConsole = new AgentConsole();
  let origin = "";
  const manager = new TerminalManager({
    console: agentConsole,
    workPath: async (id) => (id === "chat_1" ? folder : null),
    env: () => ({ PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: folder, SHELL: "/bin/sh" }),
    allowedOrigins: () => [origin],
    host,
  });
  const server: Server = createServer();
  server.on("upgrade", (request, socket, head) => {
    if (!manager.handleUpgrade(request, socket, head)) socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
  cleanups.push(
    () => rmSync(folder, { recursive: true, force: true }),
    () => new Promise<void>((resolve) => server.close(() => resolve())),
    () => manager.close(),
  );
  const open = (ticket: string, headers: Record<string, string> = { Origin: origin }) =>
    new WebSocket(`ws://127.0.0.1:${port}${terminalSocketPath}?ticket=${encodeURIComponent(ticket)}`, { headers });
  return { manager, agentConsole, open, origin, folder };
}

function collect(socket: WebSocket): { text: () => string; until: (needle: string) => Promise<void> } {
  let text = "";
  const waiters: { needle: string; resolve: () => void }[] = [];
  socket.on("message", (raw: Buffer) => {
    const message = JSON.parse(raw.toString("utf8")) as { type: string; data?: string };
    if (message.type === "output") text += message.data ?? "";
    for (const waiter of waiters.filter((item) => text.includes(item.needle))) waiter.resolve();
  });
  return {
    text: () => text,
    until: (needle) =>
      new Promise((resolve, reject) => {
        if (text.includes(needle)) return resolve();
        const timer = setTimeout(() => reject(new Error(`no "${needle}" in: ${text.slice(-500)}`)), 8000);
        waiters.push({
          needle,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
        });
      }),
  };
}

function refusal(socket: WebSocket): Promise<number> {
  return new Promise((resolve) => {
    socket.on("unexpected-response", (_request, response) => resolve(response.statusCode ?? 0));
    socket.on("error", () => resolve(-1));
  });
}

describe("terminal sockets", () => {
  it("accept a ticket once, from an allowed origin only", async () => {
    const { manager, open } = await setup();
    expect(await refusal(open("nope"))).toBe(401);
    const ticket = manager.issueTicket("chat_1", "agent") ?? "";
    expect(await refusal(open(ticket, { Origin: "http://evil.example" }))).toBe(403);
    const socket = open(ticket);
    await new Promise((resolve) => socket.once("open", resolve));
    socket.close();
    expect(await refusal(open(ticket))).toBe(401);
    expect(manager.issueTicket("chat_1", "t999")).toBeNull();
  });

  it("shows what the agent ran in the agent terminal, history included", async () => {
    const { manager, agentConsole, open } = await setup();
    agentConsole.command("chat_1", "pnpm test billing");
    agentConsole.output("chat_1", "42 passed\n");
    const socket = open(manager.issueTicket("chat_1", "agent") ?? "");
    const output = collect(socket);
    await output.until("42 passed");
    expect(output.text()).toContain("pnpm test billing");
    socket.close();
  });
});

describe("terminal host", () => {
  it("starts terminals through the host it was given", async () => {
    const spawned: PtyRequest[] = [];
    const host: ProcessHost = {
      ...localProcesses,
      ptyAvailable: async () => true,
      spawnPty: async (request) => {
        spawned.push(request);
        let emit: (data: string) => void = () => undefined;
        setTimeout(() => emit("  Local:   http://localhost:5200/\r\n"), 10);
        return {
          onData: (listener) => {
            emit = listener;
          },
          onExit: () => undefined,
          write: () => undefined,
          resize: () => undefined,
          kill: () => undefined,
        };
      },
    };
    const { manager, folder } = await setup(host);
    expect(await manager.available()).toBe(true);
    const terminal = await manager.startDevServer("chat_1", "npm run dev");
    expect(await manager.waitForUrl("chat_1", terminal.id, 2000)).toBe("http://localhost:5200/");
    expect(spawned).toHaveLength(1);
    expect(spawned[0]).toMatchObject({
      file: "/bin/sh",
      args: ["-c", "npm run dev"],
      cwd: folder,
      cols: 100,
      rows: 30,
    });
    expect(spawned[0]?.env.TERM).toBe("xterm-256color");
  });
});

describe.skipIf(!ptyReady)("real terminals", () => {
  it("opens a terminal and reads what it prints, as the desktop smoke test does", async () => {
    expect(await checkTerminal()).toBe(true);
  });

  it("runs what the person types in the session folder", async () => {
    const { manager, open, folder } = await setup();
    const terminal = await manager.createShell("chat_1");
    const socket = open(manager.issueTicket("chat_1", terminal.id) ?? "");
    const output = collect(socket);
    await new Promise((resolve) => socket.once("open", resolve));
    socket.send(JSON.stringify({ type: "resize", cols: 120, rows: 40 }));
    socket.send(JSON.stringify({ type: "input", data: "pwd; echo moss-pty-$((40+2))\r" }));
    await output.until("moss-pty-42");
    expect(output.text()).toContain(folder);
    expect(manager.recentOutput("chat_1", terminal.id, 4000)).toContain("moss-pty-42");
    socket.close();
  });

  it("finds the dev server address for the preview", async () => {
    const { manager } = await setup();
    const terminal = await manager.startDevServer("chat_1", "echo '  Local:   http://localhost:5199/'; sleep 5");
    expect(await manager.waitForUrl("chat_1", terminal.id, 5000)).toBe("http://localhost:5199/");
    expect(manager.previewUrls("chat_1")).toEqual(["http://localhost:5199/"]);
    expect(manager.list("chat_1").map((item) => item.kind)).toEqual(["agent", "dev_server"]);
  });
});

describe("dev_server tool", () => {
  it("does not start anything when the person denies", async () => {
    const { manager } = await setup();
    const asked: ApprovalRequest[] = [];
    const approvals: Pick<ApprovalService, "request" | "companyRequires"> = {
      request: async (request: ApprovalRequest): Promise<ApprovalDecision> => {
        asked.push(request);
        return "deny";
      },
      companyRequires: async () => false,
    };
    const [devServer] = terminalTools({
      gate: new CodeGate(approvals),
      terminals: manager,
      session: async () => ({ id: "chat_1", folderName: "billing-api", permissionMode: "ask" }),
    });
    const result = await devServer?.run(
      { command: "npm run dev" },
      { conversationId: "chat_1", signal: new AbortController().signal },
    );
    if (ptyReady) {
      expect(result?.isError).toBe(true);
      expect(asked[0]).toMatchObject({ kind: "command", detail: "npm run dev" });
    }
    expect(manager.list("chat_1").map((item) => item.kind)).toEqual(["agent"]);
  });
});
