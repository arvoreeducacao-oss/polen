import { z } from "zod";
import type { CommandConsent, ProcessHost } from "../../workspace-host/index.ts";
import { runCommand } from "./shell.ts";

const recorder = "/usr/local/bin/polen-video";
export const previewTimeoutMs = 3 * 60_000;
export const makeTimeoutMs = 40 * 60_000;

const Problems = z.array(z.string()).default([]);
const Failed = z.object({ ok: z.literal(false), reason: z.string() });
export const PreviewedVideo = z.object({
  ok: z.literal(true),
  seconds: z.number(),
  width: z.number(),
  height: z.number(),
  moments: z.array(z.number()),
  problems: Problems,
});
export const MadeVideo = z.object({
  ok: z.literal(true),
  files: z.array(z.object({ path: z.string(), bytes: z.number() })),
  seconds: z.number(),
  width: z.number(),
  height: z.number(),
  sound: z.boolean(),
  problems: Problems,
});

export const quoted = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

export function lastAnswer<T>(output: string, shape: z.ZodType<T>): T | string {
  for (const line of output.trim().split("\n").reverse()) {
    if (!line.startsWith('{"ok"')) continue;
    try {
      const value: unknown = JSON.parse(line);
      const failed = Failed.safeParse(value);
      if (failed.success) return failed.data.reason;
      const answer = shape.safeParse(value);
      if (answer.success) return answer.data;
    } catch {
      continue;
    }
  }
  return "the recorder gave no answer";
}

export type Recording = {
  args: string[];
  cwd: string;
  processes: ProcessHost;
  timeoutMs: number;
  signal: AbortSignal;
  consent: CommandConsent;
  before?: string;
  onStart?: () => void;
  onOutput?: (chunk: string) => void;
};

export class VideoRecorder {
  private readonly program: string;
  private line: Promise<unknown> = Promise.resolve();

  constructor(program: string = recorder) {
    this.program = program;
  }

  record(recording: Recording): Promise<string> {
    const next = this.line.then(
      () => this.run(recording),
      () => this.run(recording),
    );
    this.line = next.catch(() => undefined);
    return next;
  }

  private async run({ args, cwd, processes, timeoutMs, signal, consent, before, onStart, onOutput }: Recording) {
    signal.throwIfAborted();
    onStart?.();
    const command = [this.program, ...args].map(quoted).join(" ");
    const result = await runCommand(
      {
        command: before ? `${before} && ${command}` : command,
        cwd,
        env: {},
        timeoutMs,
        signal,
        consent,
        ...(onOutput ? { onOutput } : {}),
      },
      processes,
    );
    return result.timedOut
      ? JSON.stringify({ ok: false, reason: "it took too long; make the video shorter or the page lighter" })
      : result.output;
  }
}
