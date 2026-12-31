import { request as httpRequest } from "node:http";
import { WebSocket } from "ws";
import {
  FsResponse,
  RunEvent,
  TerminalServerMessage,
  fsPath,
  healthPath,
  largeFileLimit,
  runPath,
  terminalPath,
  workbenchProtocolHeader,
  type DirEntry,
  type FileInfo,
  type FsRequest,
  type RunFailure,
  type RunRequest,
  type TerminalOpen,
} from "./protocol.ts";

export type { DirEntry, EntryType, FileInfo, FsFailure } from "./protocol.ts";

export type RunResult = {
  exitCode: number | null;
  output: string;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
  failure: RunFailure | "unreachable" | null;
};

const fsResponseLimit = Math.ceil(largeFileLimit / 3) * 4 + 64_000;

export type WorkbenchTerminal = {
  onData: (listener: (data: string) => void) => void;
  onExit: (listener: (event: { exitCode: number | null }) => void) => void;
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  kill: () => void;
};

export class WorkbenchError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`workbench_${reason}`);
    this.reason = reason;
  }
}

export class WorkbenchClient {
  private readonly socketPath: string;

  constructor(options: { socketPath: string }) {
    this.socketPath = options.socketPath;
  }

  async health(): Promise<boolean> {
    return (await this.protocol()) !== null;
  }

  protocol(): Promise<number | null> {
    return new Promise((resolve) => {
      const request = httpRequest({ socketPath: this.socketPath, path: healthPath, method: "GET", timeout: 5000 });
      request.on("response", (response) => {
        response.resume();
        const running = Number(response.headers[workbenchProtocolHeader] ?? 1);
        resolve(response.statusCode === 200 && Number.isInteger(running) ? running : null);
      });
      request.on("timeout", () => request.destroy());
      request.on("error", () => resolve(null));
      request.end();
    });
  }

  run(
    input: RunRequest & { signal?: AbortSignal; onOutput?: (chunk: string) => void; outputLimit?: number },
  ): Promise<RunResult> {
    const { signal, onOutput, outputLimit = 60_000, ...body } = input;
    return new Promise((resolve) => {
      const result: RunResult = {
        exitCode: null,
        output: "",
        stdout: "",
        stderr: "",
        timedOut: false,
        truncated: false,
        failure: null,
      };
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", abort);
        resolve(result);
      };
      const request = httpRequest({
        socketPath: this.socketPath,
        path: runPath,
        method: "POST",
        headers: { "content-type": "application/json" },
      });
      const abort = () => request.destroy();
      if (signal?.aborted) {
        result.failure = "unreachable";
        finish();
        return;
      }
      signal?.addEventListener("abort", abort, { once: true });
      request.on("response", (response) => {
        let pending = "";
        response.setEncoding("utf8");
        const handle = (line: string) => {
          if (!line.trim()) return;
          let decoded: unknown;
          try {
            decoded = JSON.parse(line);
          } catch {
            return;
          }
          const event = RunEvent.safeParse(decoded);
          if (!event.success) return;
          if (event.data.type === "output") {
            const { data, stream } = event.data;
            onOutput?.(data);
            if (result.output.length < outputLimit) result.output += data;
            else result.truncated = true;
            if (result[stream].length < outputLimit) result[stream] += data;
            else result.truncated = true;
          } else if (event.data.type === "exit") {
            result.exitCode = event.data.code;
            result.timedOut = event.data.timedOut;
            result.truncated ||= event.data.truncated;
          } else {
            result.failure = event.data.reason;
          }
        };
        response.on("data", (chunk: string) => {
          pending += chunk;
          let newline = pending.indexOf("\n");
          while (newline >= 0) {
            handle(pending.slice(0, newline));
            pending = pending.slice(newline + 1);
            newline = pending.indexOf("\n");
          }
        });
        response.on("end", () => {
          handle(pending);
          for (const field of ["output", "stdout", "stderr"] as const) {
            if (result[field].length <= outputLimit) continue;
            result[field] = result[field].slice(0, outputLimit);
            result.truncated = true;
          }
          finish();
        });
        response.on("error", finish);
      });
      request.on("error", () => {
        result.failure ??= "unreachable";
        finish();
      });
      request.end(JSON.stringify(body));
    });
  }

  async readFile(path: string, options: { maxBytes?: number; start?: number; root?: string } = {}): Promise<Buffer> {
    const answer = await this.fs({ op: "read", path, ...options });
    return Buffer.from(answer.data ?? "", "base64");
  }

  async writeFile(path: string, data: Buffer | string, options: { mode?: number; root?: string } = {}): Promise<void> {
    await this.fs({ op: "write", path, data: Buffer.from(data).toString("base64"), ...options });
  }

  async list(path: string, options: { root?: string } = {}): Promise<DirEntry[]> {
    return (await this.fs({ op: "list", path, ...options })).entries ?? [];
  }

  async stat(path: string, options: { root?: string } = {}): Promise<FileInfo | null> {
    return (await this.fs({ op: "stat", path, ...options })).info ?? null;
  }

  async realpath(path: string, options: { root?: string } = {}): Promise<string> {
    const answer = await this.fs({ op: "realpath", path, ...options });
    if (answer.path === undefined) throw new WorkbenchError("failed");
    return answer.path;
  }

  async mkdir(path: string, options: { recursive?: boolean; root?: string } = {}): Promise<void> {
    await this.fs({ op: "mkdir", path, ...options });
  }

  async remove(path: string, options: { recursive?: boolean; force?: boolean; root?: string } = {}): Promise<void> {
    await this.fs({ op: "remove", path, ...options });
  }

  private async fs(body: FsRequest): Promise<Extract<FsResponse, { ok: true }>> {
    const answer = await this.files(body);
    if (!answer.ok) throw new WorkbenchError(answer.error);
    return answer;
  }

  files(body: FsRequest): Promise<FsResponse> {
    return new Promise((resolve, reject) => {
      const request = httpRequest({
        socketPath: this.socketPath,
        path: fsPath,
        method: "POST",
        headers: { "content-type": "application/json" },
      });
      request.on("response", (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > fsResponseLimit) {
            request.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          let decoded: unknown;
          try {
            decoded = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            reject(new WorkbenchError("unreachable"));
            return;
          }
          const answer = FsResponse.safeParse(decoded);
          if (answer.success) resolve(answer.data);
          else reject(new WorkbenchError("unreachable"));
        });
        response.on("error", () => reject(new WorkbenchError("unreachable")));
      });
      request.on("error", () => reject(new WorkbenchError("unreachable")));
      request.on("close", () => reject(new WorkbenchError("unreachable")));
      request.end(JSON.stringify(body));
    });
  }

  terminal(open: Omit<TerminalOpen, "type">): Promise<WorkbenchTerminal> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws+unix://${this.socketPath}:${terminalPath}`);
      const dataListeners: ((data: string) => void)[] = [];
      const exitListeners: ((event: { exitCode: number | null }) => void)[] = [];
      let ready = false;
      let exited = false;
      const exit = (exitCode: number | null) => {
        if (exited) return;
        exited = true;
        for (const listener of exitListeners) listener({ exitCode });
      };
      const send = (message: unknown) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
      };
      const terminal: WorkbenchTerminal = {
        onData: (listener) => dataListeners.push(listener),
        onExit: (listener) => exitListeners.push(listener),
        write: (data) => send({ type: "input", data }),
        resize: (cols, rows) => send({ type: "resize", cols, rows }),
        kill: () => socket.close(),
      };
      socket.on("message", (raw: Buffer) => {
        let decoded: unknown;
        try {
          decoded = JSON.parse(raw.toString("utf8"));
        } catch {
          return;
        }
        const message = TerminalServerMessage.safeParse(decoded);
        if (!message.success) return;
        const event = message.data;
        if (event.type === "ready") {
          ready = true;
          resolve(terminal);
        } else if (event.type === "output") {
          for (const listener of dataListeners) listener(event.data);
        } else if (event.type === "exit") {
          exit(event.code);
        } else if (!ready) {
          reject(new WorkbenchError(event.reason));
        } else {
          exit(null);
        }
      });
      socket.on("close", () => {
        if (!ready) reject(new WorkbenchError("unreachable"));
        exit(null);
      });
      socket.on("error", () => {
        if (!ready) reject(new WorkbenchError("unreachable"));
      });
      socket.on("open", () => send({ type: "open", ...open }));
    });
  }
}
