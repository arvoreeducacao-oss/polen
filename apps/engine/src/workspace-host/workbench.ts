import { WorkbenchError, type WorkbenchClient } from "@polen/workbench";
import { largeFileLimit } from "@polen/workbench/protocol";
import { fileReadLimit, shellOutputLimit } from "./local.ts";
import {
  WorkspaceFileError,
  WorkspaceUnavailableError,
  type FileFailure,
  type FileHost,
  type ProcessHost,
  type WorkspaceHost,
} from "./types.ts";

const machineVariables = new Set([
  "HOME",
  "PATH",
  "PWD",
  "OLDPWD",
  "SHELL",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "TMP",
  "TEMP",
  "HOSTNAME",
  "SHLVL",
  "_",
]);
const envName = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const minimumTimeoutMs = 1000;
const maximumTimeoutMs = 60 * 60 * 1000;

export function remoteEnv(env: NodeJS.ProcessEnv, own: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const forwarded: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || !envName.test(name)) continue;
    if (machineVariables.has(name.toUpperCase()) || own[name] === value) continue;
    forwarded[name] = value;
  }
  return forwarded;
}

function timeout(milliseconds: number): number {
  return Math.min(maximumTimeoutMs, Math.max(minimumTimeoutMs, Math.round(milliseconds)));
}

const fileFailures = new Set<FileFailure>([
  "invalid",
  "outside_root",
  "not_found",
  "too_large",
  "not_a_file",
  "not_a_directory",
  "exists",
  "failed",
]);

async function guarded<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!(error instanceof WorkbenchError)) throw error;
    if (error.reason === "unreachable") throw new WorkspaceFileError("unavailable");
    const reason = error.reason as FileFailure;
    throw new WorkspaceFileError(fileFailures.has(reason) ? reason : "failed");
  }
}

export function workbenchWorkspace(client: WorkbenchClient, root?: string): WorkspaceHost {
  const scope = root === undefined ? {} : { root };
  const processes: ProcessHost = {
    runShell: async (input) => {
      const result = await client.run({
        command: input.command,
        cwd: input.cwd,
        ...scope,
        env: remoteEnv(input.env),
        timeoutMs: timeout(input.timeoutMs),
        signal: input.signal,
        onOutput: input.onOutput,
        outputLimit: shellOutputLimit,
      });
      return {
        exitCode: result.failure ? null : result.exitCode,
        output: result.output,
        timedOut: result.timedOut,
        truncated: result.truncated,
      };
    },
    execFile: async (input) => {
      const result = await client.run({
        argv: [input.file, ...input.args],
        cwd: input.cwd,
        ...scope,
        env: remoteEnv(input.env),
        stdin: input.stdin,
        timeoutMs: timeout(input.timeoutMs),
        outputLimit: input.maxBuffer,
      });
      const failed = result.failure !== null || result.timedOut || result.truncated;
      return { code: failed ? 1 : (result.exitCode ?? 1), stdout: result.stdout, stderr: result.stderr };
    },
    ptyAvailable: () => client.health(),
    spawnPty: (input) =>
      client.terminal({
        file: input.file,
        args: input.args,
        cwd: input.cwd,
        ...scope,
        cols: input.cols,
        rows: input.rows,
        env: remoteEnv(input.env),
      }),
  };

  const files: FileHost = {
    readFile: (path, options = {}) =>
      guarded(() =>
        client.readFile(path, { maxBytes: Math.min(options.maxBytes ?? fileReadLimit, largeFileLimit), ...scope }),
      ),
    readPart: (path, start, length) =>
      guarded(() => client.readFile(path, { start, maxBytes: Math.min(length, largeFileLimit), ...scope })),
    writeFile: (path, data, options = {}) =>
      guarded(async () => {
        const bytes = Buffer.from(data);
        if (bytes.length > fileReadLimit) throw new WorkspaceFileError("too_large");
        await client.writeFile(path, bytes, {
          ...(options.mode === undefined ? {} : { mode: options.mode }),
          ...scope,
        });
      }),
    readdir: (path) => guarded(() => client.list(path, scope)),
    stat: (path) => guarded(() => client.stat(path, scope)),
    realpath: (path) => guarded(() => client.realpath(path, scope)),
    mkdir: (path, options = {}) =>
      guarded(() => client.mkdir(path, { recursive: options.recursive ?? false, ...scope })),
    rm: (path, options = {}) =>
      guarded(() =>
        client.remove(path, { recursive: options.recursive ?? false, force: options.force ?? false, ...scope }),
      ),
  };

  return { kind: "workbench", processes, files, within: (next) => workbenchWorkspace(client, next) };
}

function unavailable(): never {
  throw new WorkspaceUnavailableError();
}

export const unavailableWorkspace: WorkspaceHost = {
  kind: "unavailable",
  processes: {
    runShell: async () => unavailable(),
    execFile: async () => unavailable(),
    ptyAvailable: async () => false,
    spawnPty: async () => unavailable(),
  },
  files: {
    readFile: async () => unavailable(),
    writeFile: async () => unavailable(),
    readdir: async () => unavailable(),
    stat: async () => unavailable(),
    realpath: async () => unavailable(),
    mkdir: async () => unavailable(),
    rm: async () => unavailable(),
  },
  within: () => unavailableWorkspace,
};
