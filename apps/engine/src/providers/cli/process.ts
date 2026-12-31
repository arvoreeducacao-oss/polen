import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { ProviderError } from "../types.ts";

export function findExecutable(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const extensions = process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];
  for (const directory of (env.PATH ?? "").split(delimiter)) {
    if (!directory) continue;
    for (const extension of extensions) {
      const candidate = join(directory, command + extension);
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

export type RunOptions = {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  stdin?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export async function runToCompletion(
  executable: string,
  args: string[],
  options: RunOptions,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
      signal: options.signal,
    });
    let stdout = "";
    let stderr = "";
    const timer = options.timeoutMs ? setTimeout(() => child.kill("SIGTERM"), options.timeoutMs) : null;
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < 1_000_000) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 100_000) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") reject(new ProviderError("cli_missing"));
      else if (options.signal?.aborted) reject(new ProviderError("aborted"));
      else reject(error);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    child.stdin.end(options.stdin ?? "");
  });
}

export async function* streamJsonLines(
  executable: string,
  args: string[],
  options: RunOptions,
): AsyncGenerator<unknown, { code: number; stderr: string }> {
  const child = spawn(executable, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const onAbort = () => child.kill("SIGTERM");
  options.signal?.addEventListener("abort", onAbort, { once: true });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    if (stderr.length < 100_000) stderr += chunk.toString("utf8");
  });
  const exited = new Promise<number>((resolve, reject) => {
    child.on("error", (error) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") reject(new ProviderError("cli_missing"));
      else reject(error);
    });
    child.on("close", (code) => resolve(code ?? 1));
  });
  exited.catch(() => undefined);
  child.stdin.on("error", () => undefined);
  child.stdin.end(options.stdin ?? "");

  let buffer = "";
  try {
    for await (const chunk of child.stdout) {
      buffer += (chunk as Buffer).toString("utf8");
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) {
          const parsed = parseLine(line);
          if (parsed !== undefined) yield parsed;
        }
        newline = buffer.indexOf("\n");
      }
    }
    const last = buffer.trim();
    if (last) {
      const parsed = parseLine(last);
      if (parsed !== undefined) yield parsed;
    }
    const code = await exited;
    if (options.signal?.aborted) throw new ProviderError("aborted");
    return { code, stderr };
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    if (child.exitCode === null) child.kill("SIGTERM");
  }
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
