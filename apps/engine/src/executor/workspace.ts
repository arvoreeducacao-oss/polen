import { z } from "zod";
import { executorOps, type ExecutorRefusal } from "@polen/shared";
import { FsResponse, type FsRequest, type RunRequest } from "@polen/workbench/protocol";
import { fileReadLimit, shellOutputLimit } from "../workspace-host/local.ts";
import { remoteEnv } from "../workspace-host/workbench.ts";
import {
  WorkspaceFileError,
  WorkspaceUnavailableError,
  type CommandConsent,
  type FileFailure,
  type FileHost,
  type ProcessHost,
  type PtyProcess,
  type WorkspaceHost,
} from "../workspace-host/types.ts";
import type { ExecutorHub } from "./hub.ts";

const minimumTimeoutMs = 1000;
const maximumTimeoutMs = 60 * 60 * 1000;
const answerMarginMs = 30_000;

const RunAnswer = z.object({
  exitCode: z.number().int().nullable(),
  output: z.string(),
  stdout: z.string(),
  stderr: z.string(),
  timedOut: z.boolean(),
  truncated: z.boolean(),
  failure: z.string().nullable(),
});
type RunAnswer = z.infer<typeof RunAnswer>;

const Output = z.object({ type: z.literal("output"), data: z.string() });
const TerminalEvent = z.discriminatedUnion("type", [Output, z.object({ type: z.literal("ready") })]);
const TerminalEnd = z.object({ exitCode: z.number().int().nullable() });

function timeout(milliseconds: number): number {
  return Math.min(maximumTimeoutMs, Math.max(minimumTimeoutMs, Math.round(milliseconds)));
}

function refusedText(refusal: ExecutorRefusal): string {
  return refusal === "denied_on_mac"
    ? "The person did not allow this on their computer."
    : `The computer did not run this (${refusal}).`;
}

function fileFailureOf(refusal: ExecutorRefusal): FileFailure {
  switch (refusal) {
    case "outside_folders":
      return "outside_root";
    case "invalid":
      return "invalid";
    case "gone":
    case "turned_off":
    case "timed_out":
    case "busy":
    case "cancelled":
      return "unavailable";
    default:
      return "failed";
  }
}

type FileAnswer = Extract<FsResponse, { ok: true }>;

export type MacWorktrees = {
  add: (input: { repository: string; branch: string; base: string }) => Promise<string | null>;
  remove: (input: { repository: string; path: string }) => Promise<boolean>;
};

const AddedWorktree = z.object({ path: z.string().startsWith("/") });

export function macWorktrees(hub: ExecutorHub, deviceId: string): MacWorktrees {
  return {
    add: async (input) => {
      const outcome = await hub.call(
        deviceId,
        executorOps.worktree,
        { action: "add", ...input },
        { timeoutMs: 180_000 },
      );
      const added = outcome.ok ? AddedWorktree.safeParse(outcome.value) : null;
      return added?.success ? added.data.path : null;
    },
    remove: async (input) =>
      (await hub.call(deviceId, executorOps.worktree, { action: "remove", ...input }, { timeoutMs: 180_000 })).ok,
  };
}

export function executorWorkspace(
  hub: ExecutorHub,
  deviceId: string,
  root: string,
  conversationId?: string,
): WorkspaceHost {
  const tagged = conversationId ? { conversationId } : {};
  const fs = async (body: FsRequest): Promise<FileAnswer> => {
    const outcome = await hub.call(deviceId, executorOps.files, { ...body, root }, tagged);
    if (!outcome.ok) throw new WorkspaceFileError(fileFailureOf(outcome.refusal));
    const answer = FsResponse.safeParse(outcome.value);
    if (!answer.success) throw new WorkspaceFileError("failed");
    if (!answer.data.ok) throw new WorkspaceFileError(answer.data.error);
    return answer.data;
  };

  const files: FileHost = {
    readFile: async (path, options = {}) => {
      const answer = await fs({
        op: "read",
        path,
        maxBytes: Math.min(options.maxBytes ?? fileReadLimit, fileReadLimit),
      });
      return Buffer.from(answer.data ?? "", "base64");
    },
    writeFile: async (path, data, options = {}) => {
      const bytes = Buffer.from(data);
      if (bytes.length > fileReadLimit) throw new WorkspaceFileError("too_large");
      await fs({
        op: "write",
        path,
        data: bytes.toString("base64"),
        ...(options.mode === undefined ? {} : { mode: options.mode }),
      });
    },
    readdir: async (path) => (await fs({ op: "list", path })).entries ?? [],
    stat: async (path) => (await fs({ op: "stat", path })).info ?? null,
    realpath: async (path) => {
      const answer = await fs({ op: "realpath", path });
      if (answer.path === undefined) throw new WorkspaceFileError("failed");
      return answer.path;
    },
    mkdir: async (path, options = {}) => {
      await fs({ op: "mkdir", path, recursive: options.recursive ?? false });
    },
    rm: async (path, options = {}) => {
      await fs({ op: "remove", path, recursive: options.recursive ?? false, force: options.force ?? false });
    },
  };

  const run = async (
    request: Omit<RunRequest, "root">,
    options: {
      consent: CommandConsent | undefined;
      outputLimit: number;
      signal?: AbortSignal;
      onOutput?: (chunk: string) => void;
    },
  ): Promise<RunAnswer | { refused: ExecutorRefusal }> => {
    const outcome = await hub.call(
      deviceId,
      executorOps.run,
      {
        request: { ...request, root },
        outputLimit: options.outputLimit,
        ...(options.consent ? { consent: options.consent } : {}),
      },
      {
        ...tagged,
        timeoutMs: (request.timeoutMs ?? 120_000) + answerMarginMs,
        ...(options.signal ? { signal: options.signal } : {}),
        onEvent: (data) => {
          const event = Output.safeParse(data);
          if (event.success) options.onOutput?.(event.data.data);
        },
      },
    );
    if (!outcome.ok) return { refused: outcome.refusal };
    const answer = RunAnswer.safeParse(outcome.value);
    return answer.success ? answer.data : { refused: "failed" };
  };

  const processes: ProcessHost = {
    runShell: async (input) => {
      const result = await run(
        { command: input.command, cwd: input.cwd, env: remoteEnv(input.env), timeoutMs: timeout(input.timeoutMs) },
        {
          consent: input.consent,
          outputLimit: shellOutputLimit,
          signal: input.signal,
          ...(input.onOutput ? { onOutput: input.onOutput } : {}),
        },
      );
      if ("refused" in result) {
        return { exitCode: null, output: refusedText(result.refused), timedOut: false, truncated: false };
      }
      return {
        exitCode: result.failure ? null : result.exitCode,
        output: result.output,
        timedOut: result.timedOut,
        truncated: result.truncated,
      };
    },
    execFile: async (input) => {
      const result = await run(
        {
          argv: [input.file, ...input.args],
          cwd: input.cwd,
          env: remoteEnv(input.env),
          ...(input.stdin === undefined ? {} : { stdin: input.stdin }),
          timeoutMs: timeout(input.timeoutMs),
        },
        { consent: input.consent, outputLimit: Math.max(1000, Math.min(input.maxBuffer, 10 * 1024 * 1024)) },
      );
      if ("refused" in result) return { code: 1, stdout: "", stderr: refusedText(result.refused) };
      const failed = result.failure !== null || result.timedOut || result.truncated;
      return { code: failed ? 1 : (result.exitCode ?? 1), stdout: result.stdout, stderr: result.stderr };
    },
    ptyAvailable: async () => {
      const outcome = await hub.call(deviceId, executorOps.health, {}, { timeoutMs: 10_000 });
      return outcome.ok && z.object({ terminals: z.boolean() }).safeParse(outcome.value).data?.terminals === true;
    },
    spawnPty: (input) =>
      new Promise<PtyProcess>((resolve, reject) => {
        const dataListeners: ((data: string) => void)[] = [];
        const exitListeners: ((event: { exitCode: number | null }) => void)[] = [];
        let ready = false;
        const session = hub.open(
          deviceId,
          executorOps.terminal,
          {
            open: {
              file: input.file,
              args: input.args,
              cwd: input.cwd,
              root,
              cols: input.cols,
              rows: input.rows,
              env: remoteEnv(input.env),
            },
            ...(input.consent ? { consent: input.consent } : {}),
          },
          {
            ...tagged,
            timeoutMs: null,
            onEvent: (data) => {
              const event = TerminalEvent.safeParse(data);
              if (!event.success) return;
              if (event.data.type === "ready") {
                ready = true;
                resolve({
                  onData: (listener) => dataListeners.push(listener),
                  onExit: (listener) => exitListeners.push(listener),
                  write: (text) => session.feed({ type: "input", data: text }),
                  resize: (cols, rows) => session.feed({ type: "resize", cols, rows }),
                  kill: () => session.cancel(),
                });
                return;
              }
              for (const listener of dataListeners) listener(event.data.data);
            },
          },
        );
        void session.done.then((outcome) => {
          if (!ready) {
            reject(new WorkspaceUnavailableError());
            return;
          }
          const end = outcome.ok ? TerminalEnd.safeParse(outcome.value) : null;
          const exitCode = end?.success ? end.data.exitCode : null;
          for (const listener of exitListeners) listener({ exitCode });
        });
      }),
  };

  return {
    kind: "desktop",
    processes,
    files,
    within: (next) => executorWorkspace(hub, deviceId, next, conversationId),
  };
}
