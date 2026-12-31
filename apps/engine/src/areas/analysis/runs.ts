import { createHash, timingSafeEqual } from "node:crypto";
import type { AnalysisFailureBody, AnalysisFile, AnalysisResultBody, AnalysisRun } from "@polen/shared";
import { newId, newSecretToken } from "../../ids.ts";

export type RunFailure = AnalysisFailureBody["reason"] | "no_window" | "stopped";

export type RunOutcome = { kind: "result"; result: AnalysisResultBody } | { kind: "failed"; reason: RunFailure };

type Entry = {
  run: AnalysisRun;
  tokenHash: Buffer | null;
  finish: (outcome: RunOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
};

type Listener = (run: AnalysisRun) => void;

function hash(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export class AnalysisRuns {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<Listener>();
  private readonly claimTimeoutMs: number;
  private readonly graceMs: number;

  constructor(options: { claimTimeoutMs: number; graceMs: number }) {
    this.claimTimeoutMs = options.claimTimeoutMs;
    this.graceMs = options.graceMs;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  waiting(): AnalysisRun[] {
    return [...this.entries.values()].filter((entry) => entry.tokenHash === null).map((entry) => entry.run);
  }

  execute(input: {
    conversationId: string;
    code: string;
    files: AnalysisFile[];
    timeoutMs: number;
    signal: AbortSignal;
  }): Promise<RunOutcome> {
    const run: AnalysisRun = {
      id: newId("run"),
      conversationId: input.conversationId,
      code: input.code,
      files: input.files,
      timeoutMs: input.timeoutMs,
    };
    return new Promise((resolve) => {
      const onAbort = () => finish({ kind: "failed", reason: "stopped" });
      const finish = (outcome: RunOutcome) => {
        const entry = this.entries.get(run.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.entries.delete(run.id);
        input.signal.removeEventListener("abort", onAbort);
        resolve(outcome);
      };
      if (input.signal.aborted) {
        resolve({ kind: "failed", reason: "stopped" });
        return;
      }
      input.signal.addEventListener("abort", onAbort, { once: true });
      const timer = setTimeout(() => finish({ kind: "failed", reason: "no_window" }), this.claimTimeoutMs);
      this.entries.set(run.id, { run, tokenHash: null, finish, timer });
      for (const listener of this.listeners) listener(run);
    });
  }

  claim(id: string): { run: AnalysisRun; token: string } | null {
    const entry = this.entries.get(id);
    if (!entry || entry.tokenHash !== null) return null;
    const token = newSecretToken();
    entry.tokenHash = hash(token);
    clearTimeout(entry.timer);
    entry.timer = setTimeout(
      () => entry.finish({ kind: "failed", reason: "timeout" }),
      entry.run.timeoutMs + this.graceMs,
    );
    return { run: entry.run, token };
  }

  complete(id: string, token: string, result: AnalysisResultBody): boolean {
    const entry = this.owned(id, token);
    if (!entry) return false;
    entry.finish({ kind: "result", result });
    return true;
  }

  fail(id: string, token: string, reason: AnalysisFailureBody["reason"]): boolean {
    const entry = this.owned(id, token);
    if (!entry) return false;
    entry.finish({ kind: "failed", reason });
    return true;
  }

  close(): void {
    for (const entry of [...this.entries.values()]) entry.finish({ kind: "failed", reason: "stopped" });
    this.listeners.clear();
  }

  private owned(id: string, token: string): Entry | null {
    const entry = this.entries.get(id);
    if (!entry?.tokenHash) return null;
    const given = hash(token);
    return timingSafeEqual(given, entry.tokenHash) ? entry : null;
  }
}
