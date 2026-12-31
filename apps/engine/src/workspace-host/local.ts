import { execFile, spawn } from "node:child_process";
import type { Dirent, Stats } from "node:fs";
import { mkdir, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { withSafeGitConfig } from "@polen/workbench/safe-git";
import { loadPty } from "./pty.ts";
import {
  WorkspaceFileError,
  type CommandResult,
  type EntryType,
  type ExecRequest,
  type ExecResult,
  type FileFailure,
  type FileHost,
  type ProcessHost,
  type PtyProcess,
  type PtyRequest,
  type ShellRequest,
  type WorkspaceHost,
} from "./types.ts";

export const shellOutputLimit = 60_000;
export const fileReadLimit = 10 * 1024 * 1024;

export function shellInvocation(command: string): { file: string; args: string[] } {
  if (process.platform === "win32") return { file: "cmd.exe", args: ["/d", "/s", "/c", command] };
  return { file: "/bin/sh", args: ["-c", command] };
}

function runShell(input: ShellRequest): Promise<CommandResult> {
  return new Promise((resolve) => {
    const { file, args } = shellInvocation(input.command);
    const child = spawn(file, args, {
      cwd: input.cwd,
      env: withSafeGitConfig(input.env),
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    let output = "";
    let truncated = false;
    let timedOut = false;
    let finished = false;
    const kill = () => {
      if (child.exitCode !== null || child.pid === undefined) return;
      try {
        if (process.platform === "win32") child.kill("SIGTERM");
        else process.kill(-child.pid, "SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
      setTimeout(() => {
        if (child.exitCode !== null || child.pid === undefined) return;
        try {
          if (process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }, 2000).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, input.timeoutMs);
    const onAbort = () => kill();
    input.signal.addEventListener("abort", onAbort, { once: true });
    const collect = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      input.onOutput?.(text);
      if (output.length < shellOutputLimit) output += text;
      else truncated = true;
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const finish = (exitCode: number | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      input.signal.removeEventListener("abort", onAbort);
      if (output.length > shellOutputLimit) {
        output = output.slice(0, shellOutputLimit);
        truncated = true;
      }
      resolve({ exitCode, output, timedOut, truncated });
    };
    child.on("error", () => finish(null));
    child.on("close", (code) => finish(code));
  });
}

function runFile(input: ExecRequest): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = execFile(
      input.file,
      input.args,
      {
        cwd: input.cwd,
        env: withSafeGitConfig(input.env),
        timeout: input.timeoutMs,
        maxBuffer: input.maxBuffer,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
      },
    );
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input.stdin ?? "");
  });
}

async function spawnPty(input: PtyRequest): Promise<PtyProcess> {
  const module = await loadPty();
  if (!module) throw new Error("terminal_unavailable");
  return module.spawn(input.file, input.args, {
    name: "xterm-256color",
    cols: input.cols,
    rows: input.rows,
    cwd: input.cwd,
    env: withSafeGitConfig(input.env),
  });
}

export const localProcesses: ProcessHost = {
  runShell,
  execFile: runFile,
  ptyAvailable: async () => (await loadPty()) !== null,
  spawnPty,
};

function failureOf(error: unknown): FileFailure {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT") return "not_found";
  if (code === "ENOTDIR") return "not_a_directory";
  if (code === "EISDIR" || code === "ERR_FS_EISDIR") return "not_a_file";
  if (code === "EEXIST") return "exists";
  return "failed";
}

async function guarded<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof WorkspaceFileError) throw error;
    throw new WorkspaceFileError(failureOf(error));
  }
}

function entryType(entry: Dirent | Stats): EntryType {
  if (entry.isFile()) return "file";
  if (entry.isDirectory()) return "directory";
  if (entry.isSymbolicLink()) return "symlink";
  return "other";
}

export const localFiles: FileHost = {
  readFile: (path, options = {}) =>
    guarded(async () => {
      const info = await stat(path);
      if (!info.isFile()) throw new WorkspaceFileError("not_a_file");
      if (info.size > (options.maxBytes ?? fileReadLimit)) throw new WorkspaceFileError("too_large");
      return readFile(path);
    }),
  writeFile: (path, data, options = {}) =>
    guarded(() => writeFile(path, data, options.mode === undefined ? {} : { mode: options.mode })),
  readdir: (path) =>
    guarded(async () =>
      (await readdir(path, { withFileTypes: true })).map((entry) => ({ name: entry.name, type: entryType(entry) })),
    ),
  stat: (path) =>
    guarded(async () => {
      try {
        const info = await stat(path);
        return { type: entryType(info), size: info.size, mtimeMs: info.mtimeMs };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    }),
  realpath: (path) => guarded(() => realpath(path)),
  mkdir: (path, options = {}) =>
    guarded(async () => {
      await mkdir(path, { recursive: options.recursive ?? false });
    }),
  rm: (path, options = {}) =>
    guarded(() => rm(path, { recursive: options.recursive ?? false, force: options.force ?? false })),
};

export const localWorkspace: WorkspaceHost = {
  kind: "local",
  processes: localProcesses,
  files: localFiles,
  within: () => localWorkspace,
};
