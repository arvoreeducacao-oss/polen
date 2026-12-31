import { spawn } from "node:child_process";
import { chmodSync, constants, existsSync, realpathSync, statSync, type Dirent, type Stats } from "node:fs";
import { lchown, mkdir, open, readdir, realpath, rm, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve as resolvePath, sep } from "node:path";
import type { IPty } from "node-pty";
import { WebSocketServer, type WebSocket } from "ws";
import {
  FsRequest,
  RunRequest,
  TerminalClientMessage,
  fsPath,
  healthPath,
  runPath,
  terminalPath,
  workbenchProtocol,
  workbenchProtocolHeader,
  type EntryType,
  type FsFailure,
  type FsOperation,
  type FsResponse,
  type RunEvent,
  type TerminalServerMessage,
  touchesGitFolder,
} from "./protocol.ts";
import { withSafeGitConfig } from "./safe-git.ts";

type PtyModule = { spawn: (file: string, args: string[], options: Record<string, unknown>) => IPty };

const requestLimit = 16_000_000;
const streamedOutputLimit = 20_000_000;

const secretName =
  /(^|_)(API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|CREDENTIALS?|PRIVATE|AUTH|SESSION|COOKIE|DSN)(_|$)/i;
const secretPrefixes = [
  "POLEN_",
  "MOSS_",
  "ANTHROPIC_",
  "OPENAI_",
  "GEMINI_",
  "GOOGLE_",
  "AWS_",
  "CLAUDE_CODE_",
  "CODEX_",
];

export function cleanEnv(...sources: NodeJS.ProcessEnv[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const source of sources) {
    for (const [name, value] of Object.entries(source)) {
      if (value === undefined) continue;
      const upper = name.toUpperCase();
      if (secretPrefixes.some((prefix) => upper.startsWith(prefix)) || secretName.test(upper)) continue;
      env[name] = value;
    }
  }
  return env;
}

let loadingPty: Promise<PtyModule | null> | null = null;

function loadPty(): Promise<PtyModule | null> {
  loadingPty ??= (async () => {
    try {
      const name = "node-pty";
      const loaded = (await import(name)) as Partial<PtyModule> & { default?: PtyModule };
      const module = typeof loaded.spawn === "function" ? (loaded as PtyModule) : (loaded.default ?? null);
      if (module) {
        const require = createRequire(import.meta.url);
        const root = dirname(require.resolve("node-pty/package.json"));
        for (const helper of [
          join(root, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"),
          join(root, "build", "Release", "spawn-helper"),
        ]) {
          if (existsSync(helper) && (statSync(helper).mode & 0o111) === 0) chmodSync(helper, 0o755);
        }
      }
      return module;
    } catch {
      return null;
    }
  })();
  return loadingPty;
}

class FsError extends Error {
  readonly failure: FsFailure;
  constructor(failure: FsFailure) {
    super(failure);
    this.failure = failure;
  }
}

function fsFailure(error: unknown): FsFailure {
  if (error instanceof FsError) return error.failure;
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT") return "not_found";
  if (code === "ENOTDIR") return "not_a_directory";
  if (code === "EISDIR" || code === "ERR_FS_EISDIR") return "not_a_file";
  if (code === "EEXIST") return "exists";
  return "failed";
}

function entryType(entry: Dirent | Stats): EntryType {
  if (entry.isFile()) return "file";
  if (entry.isDirectory()) return "directory";
  if (entry.isSymbolicLink()) return "symlink";
  return "other";
}

async function realpathOfDeepestExisting(target: string): Promise<{ path: string; exists: boolean }> {
  const missing: string[] = [];
  let current = target;
  while (true) {
    try {
      const real = await realpath(current);
      return { path: missing.length > 0 ? join(real, ...missing.reverse()) : real, exists: missing.length === 0 };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      missing.push(basename(current));
      current = parent;
    }
  }
}

function killGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    return;
  }
}

export type AgentUser = { uid: number; gid: number };

export const setprivPath = "/usr/bin/setpriv";

export function agentInvocation(agent: AgentUser | null, file: string, args: string[]): [string, string[]] {
  if (!agent) return [file, args];
  return [
    setprivPath,
    [
      "--reuid",
      String(agent.uid),
      "--regid",
      String(agent.gid),
      "--clear-groups",
      "--no-new-privs",
      "--",
      file,
      ...args,
    ],
  ];
}

export function createWorkbenchServer(options: {
  root: string;
  env?: NodeJS.ProcessEnv;
  agent?: AgentUser | null;
  protectGitFolders?: boolean;
}): Server {
  const root = realpathSync(options.root);
  const baseEnv = cleanEnv(options.env ?? process.env);
  const agent = options.agent ?? null;
  const handOver = async (paths: string[]) => {
    if (!agent) return;
    for (const path of paths) await lchown(path, agent.uid, agent.gid);
  };

  const isInside = (path: string, scope = root) =>
    path === scope || path.startsWith(scope.endsWith(sep) ? scope : scope + sep);

  const scopeOf = (requested: string | undefined): string | null => {
    if (requested === undefined) return root;
    try {
      const resolved = realpathSync(requested);
      return isInside(resolved) ? resolved : null;
    } catch {
      return null;
    }
  };

  const inside = (cwd: string, requested: string | undefined): string | null => {
    const scope = scopeOf(requested);
    if (!scope) return null;
    try {
      const resolved = realpathSync(cwd);
      return isInside(resolved, scope) ? resolved : null;
    } catch {
      return null;
    }
  };

  const readBody = (request: IncomingMessage): Promise<unknown> =>
    new Promise((resolve) => {
      let size = 0;
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > requestLimit) {
          request.destroy();
          resolve(null);
          return;
        }
        chunks.push(chunk);
      });
      request.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          resolve(null);
        }
      });
      request.on("error", () => resolve(null));
    });

  const fileScope = (requested: string | undefined): string => {
    const scope = scopeOf(requested);
    if (!scope) throw new FsError("outside_root");
    return scope;
  };

  const confine = async (path: string, scope: string): Promise<{ path: string; exists: boolean }> => {
    if (path.includes("\0")) throw new FsError("invalid");
    const resolved = await realpathOfDeepestExisting(resolvePath(path));
    if (!isInside(resolved.path, scope)) throw new FsError("outside_root");
    return resolved;
  };

  const changeable = (paths: string[]) => {
    if (options.protectGitFolders && paths.some(touchesGitFolder)) throw new FsError("outside_root");
  };

  const existing = async (path: string, scope: string): Promise<string> => {
    const resolved = await confine(path, scope);
    if (!resolved.exists) throw new FsError("not_found");
    return resolved.path;
  };

  const remove = async (path: string, scope: string, options: { recursive: boolean; force: boolean }) => {
    if (path.includes("\0")) throw new FsError("invalid");
    const target = resolvePath(path);
    const parent = await realpathOfDeepestExisting(dirname(target));
    const resolved = join(parent.path, basename(target));
    if (resolved === root || !isInside(resolved, scope)) throw new FsError("outside_root");
    changeable([target, resolved]);
    if (!parent.exists) {
      if (options.force) return;
      throw new FsError("not_found");
    }
    await rm(resolved, options);
  };

  const fileOperation = async (input: FsOperation): Promise<FsResponse> => {
    const scope = fileScope(input.root);
    if (input.op === "remove") {
      await remove(input.path, scope, { recursive: input.recursive, force: input.force });
      return { ok: true };
    }
    if (input.op === "read") {
      const path = await existing(input.path, scope);
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const info = await handle.stat();
        if (!info.isFile()) throw new FsError("not_a_file");
        if (input.start !== undefined) {
          const part = Buffer.alloc(Math.min(input.maxBytes, Math.max(0, info.size - input.start)));
          let filled = 0;
          while (filled < part.length) {
            const { bytesRead } = await handle.read(part, filled, part.length - filled, input.start + filled);
            if (bytesRead === 0) break;
            filled += bytesRead;
          }
          return { ok: true, data: part.subarray(0, filled).toString("base64") };
        }
        if (info.size > input.maxBytes) throw new FsError("too_large");
        return { ok: true, data: (await handle.readFile()).toString("base64") };
      } finally {
        await handle.close();
      }
    }
    if (input.op === "write") {
      const target = await confine(input.path, scope);
      if (target.path === root) throw new FsError("not_a_file");
      changeable([resolvePath(input.path), target.path]);
      const handle = await open(
        target.path,
        constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
        input.mode ?? 0o644,
      );
      try {
        await handle.writeFile(Buffer.from(input.data, "base64"));
        if (agent) await handle.chown(agent.uid, agent.gid);
      } finally {
        await handle.close();
      }
      return { ok: true };
    }
    if (input.op === "list") {
      const entries = await readdir(await existing(input.path, scope), { withFileTypes: true });
      return { ok: true, entries: entries.map((entry) => ({ name: entry.name, type: entryType(entry) })) };
    }
    if (input.op === "stat") {
      const target = await confine(input.path, scope);
      if (!target.exists) return { ok: true, info: null };
      const info = await stat(target.path);
      return { ok: true, info: { type: entryType(info), size: info.size, mtimeMs: info.mtimeMs } };
    }
    if (input.op === "realpath") return { ok: true, path: await existing(input.path, scope) };
    const target = await confine(input.path, scope);
    changeable([resolvePath(input.path), target.path]);
    if (target.exists && !input.recursive) throw new FsError("exists");
    const created: string[] = [];
    for (let current = target.path; !existsSync(current); current = dirname(current)) created.unshift(current);
    await mkdir(target.path, { recursive: input.recursive });
    await handOver(created);
    return { ok: true };
  };

  const files = async (request: IncomingMessage, response: ServerResponse) => {
    const parsed = FsRequest.safeParse(await readBody(request));
    let answer: FsResponse;
    if (!parsed.success) answer = { ok: false, error: "invalid" };
    else {
      try {
        answer = await fileOperation(parsed.data);
      } catch (error) {
        answer = { ok: false, error: fsFailure(error) };
      }
    }
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(answer));
  };

  const run = async (request: IncomingMessage, response: ServerResponse) => {
    const send = (event: RunEvent) => {
      if (!response.writableEnded) response.write(`${JSON.stringify(event)}\n`);
    };
    response.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    const parsed = RunRequest.safeParse(await readBody(request));
    if (!parsed.success) {
      send({ type: "error", reason: "invalid" });
      response.end();
      return;
    }
    const input = parsed.data;
    const cwd = inside(input.cwd, input.root);
    if (!cwd) {
      send({ type: "error", reason: "outside_root" });
      response.end();
      return;
    }
    const [requested, ...requestedArgs] =
      input.command !== undefined ? ["/bin/sh", "-c", input.command] : (input.argv ?? []);
    const [file, args] = agentInvocation(agent, requested ?? "/bin/sh", requestedArgs);
    const child = spawn(file, args, {
      cwd,
      env: withSafeGitConfig(cleanEnv(baseEnv, input.env)),
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
    });
    let streamed = 0;
    let truncated = false;
    let timedOut = false;
    let finished = false;
    const forward = (stream: "stdout" | "stderr") => (chunk: Buffer) => {
      if (streamed >= streamedOutputLimit) {
        truncated = true;
        return;
      }
      streamed += chunk.length;
      send({ type: "output", data: chunk.toString("utf8"), stream });
    };
    const stop = () => {
      killGroup(child.pid, "SIGTERM");
      setTimeout(() => killGroup(child.pid, "SIGKILL"), 2000).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, input.timeoutMs);
    child.stdout.on("data", forward("stdout"));
    child.stderr.on("data", forward("stderr"));
    child.stdin.on("error", () => undefined);
    child.stdin.end(input.stdin ?? "");
    response.on("close", () => {
      if (!finished) stop();
    });
    child.on("error", () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      send({ type: "error", reason: "spawn_failed" });
      response.end();
    });
    child.on("close", (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      send({ type: "exit", code, timedOut, truncated });
      response.end();
    });
  };

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 2_000_000 });

  const terminal = (socket: WebSocket) => {
    let pty: IPty | null = null;
    const send = (message: TerminalServerMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };
    const fail = (reason: "invalid" | "outside_root" | "spawn_failed" | "unavailable") => {
      send({ type: "error", reason });
      socket.close();
    };
    socket.on("message", async (raw: Buffer) => {
      let decoded: unknown;
      try {
        decoded = JSON.parse(raw.toString("utf8"));
      } catch {
        return fail("invalid");
      }
      const parsed = TerminalClientMessage.safeParse(decoded);
      if (!parsed.success) return fail("invalid");
      const message = parsed.data;
      if (message.type === "open") {
        if (pty) return fail("invalid");
        const cwd = inside(message.cwd, message.root);
        if (!cwd) return fail("outside_root");
        const module = await loadPty();
        if (!module) return fail("unavailable");
        try {
          const [file, args] = agentInvocation(agent, message.file, message.args);
          pty = module.spawn(file, args, {
            name: "xterm-256color",
            cols: message.cols,
            rows: message.rows,
            cwd,
            env: withSafeGitConfig({
              ...cleanEnv(baseEnv, message.env),
              TERM: "xterm-256color",
              COLORTERM: "truecolor",
            }),
          });
        } catch {
          return fail("spawn_failed");
        }
        send({ type: "ready" });
        pty.onData((data) => send({ type: "output", data }));
        pty.onExit(({ exitCode }) => {
          send({ type: "exit", code: exitCode });
          socket.close();
        });
        return;
      }
      if (!pty) return fail("invalid");
      if (message.type === "input") pty.write(message.data);
      else pty.resize(message.cols, message.rows);
    });
    socket.on("close", () => {
      if (!pty) return;
      try {
        pty.kill();
      } catch {
        return;
      }
    });
  };

  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://workbench.invalid").pathname;
    if (path === healthPath && request.method === "GET") {
      response.writeHead(200, {
        "content-type": "text/plain",
        [workbenchProtocolHeader]: String(workbenchProtocol),
      });
      response.end("ok");
      return;
    }
    if (path === runPath && request.method === "POST") {
      void run(request, response);
      return;
    }
    if (path === fsPath && request.method === "POST") {
      void files(request, response);
      return;
    }
    response.writeHead(404);
    response.end();
  });
  server.on("upgrade", (request, socket, head) => {
    const path = new URL(request.url ?? "/", "http://workbench.invalid").pathname;
    if (path !== terminalPath) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, terminal);
  });
  server.on("close", () => sockets.close());
  return server;
}
