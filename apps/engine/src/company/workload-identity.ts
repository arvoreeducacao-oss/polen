import { randomBytes } from "node:crypto";
import { readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { WorkloadIdentityAudience, type WorkloadIdentityToken } from "@polen/shared";
import type { CompanyClient } from "./client.ts";

export type IdentityTokenClient = Pick<CompanyClient, "identityTokens">;

export const identityRetryMs = 30_000;
export const identityStartRetryMs = 1_000;
export const identityStartLimitMs = 45_000;
export const identityIdlePollMs = 5 * 60_000;
const minimumRenewMs = 10_000;
const renewShare = 2 / 3;
const tokenSuffix = ".jwt";
const partialSuffix = ".partial";

type Timer = ReturnType<typeof setTimeout>;

export type WorkloadIdentityOptions = {
  client: IdentityTokenClient;
  directory: string;
  now?: () => number;
  schedule?: (run: () => void, ms: number) => Timer;
  cancel?: (timer: Timer) => void;
};

export function tokenFileName(audience: string): string | null {
  const parsed = WorkloadIdentityAudience.safeParse(audience);
  return parsed.success && parsed.data === audience ? `${audience}${tokenSuffix}` : null;
}

export class WorkloadIdentityFiles {
  private readonly client: IdentityTokenClient;
  private readonly directory: string;
  private readonly now: () => number;
  private readonly schedule: (run: () => void, ms: number) => Timer;
  private readonly cancel: (timer: Timer) => void;
  private timer: Timer | null = null;
  private stopped = false;
  private running: Promise<number | null> | null = null;
  private startEndsAt = 0;
  private startWait: Promise<void> = Promise.resolve();
  private endStart: () => void = () => undefined;

  constructor(options: WorkloadIdentityOptions) {
    this.client = options.client;
    this.directory = options.directory;
    this.now = options.now ?? Date.now;
    this.schedule =
      options.schedule ??
      ((run, ms) => {
        const timer = setTimeout(run, ms);
        timer.unref();
        return timer;
      });
    this.cancel = options.cancel ?? clearTimeout;
  }

  start(): void {
    this.stopped = false;
    this.startEndsAt = this.now() + identityStartLimitMs;
    this.startWait = new Promise((resolve) => {
      const limit = setTimeout(resolve, identityStartLimitMs);
      limit.unref();
      this.endStart = () => {
        clearTimeout(limit);
        resolve();
      };
    });
    this.next(0);
  }

  ready(): Promise<void> {
    return this.startWait;
  }

  stop(): void {
    this.stopped = true;
    this.endStart();
    if (this.timer) this.cancel(this.timer);
    this.timer = null;
  }

  refresh(): Promise<number | null> {
    this.running ??= this.renew().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private next(ms: number): void {
    if (this.stopped) return;
    if (this.timer) this.cancel(this.timer);
    this.timer = this.schedule(() => {
      this.timer = null;
      void this.refresh().then((delay) => {
        if (delay !== null) this.next(delay);
      });
    }, ms);
  }

  private async renew(): Promise<number | null> {
    let answer: Awaited<ReturnType<IdentityTokenClient["identityTokens"]>>;
    try {
      answer = await this.client.identityTokens();
    } catch {
      answer = null;
    }
    if (answer === "refused") {
      await this.keepOnly([]).catch(() => undefined);
      this.endStart();
      return null;
    }
    if (answer === null) return this.retryDelay();
    try {
      const kept = await this.write(answer.tokens);
      await this.keepOnly(kept);
    } catch {
      return this.retryDelay();
    }
    this.startEndsAt = 0;
    this.endStart();
    return this.delayFor(answer.tokens);
  }

  private retryDelay(): number {
    return this.now() < this.startEndsAt ? identityStartRetryMs : identityRetryMs;
  }

  private delayFor(tokens: readonly WorkloadIdentityToken[]): number {
    if (tokens.length === 0) return identityIdlePollMs;
    const now = this.now();
    const soonest = Math.min(...tokens.map((token) => Date.parse(token.expiresAt)));
    return Math.max(minimumRenewMs, Math.floor((soonest - now) * renewShare));
  }

  private async write(tokens: readonly WorkloadIdentityToken[]): Promise<string[]> {
    const kept: string[] = [];
    for (const token of tokens) {
      const name = tokenFileName(token.audience);
      if (!name) continue;
      const partial = join(this.directory, `.${name}.${randomBytes(6).toString("hex")}${partialSuffix}`);
      try {
        await writeFile(partial, token.token, { mode: 0o400, flag: "wx" });
        await rename(partial, join(this.directory, name));
      } catch (error) {
        await unlink(partial).catch(() => undefined);
        throw error;
      }
      kept.push(name);
    }
    return kept;
  }

  private async keepOnly(names: readonly string[]): Promise<void> {
    const keep = new Set(names);
    const entries = await readdir(this.directory).catch(() => [] as string[]);
    await Promise.all(
      entries
        .filter((entry) => entry.endsWith(partialSuffix) || (entry.endsWith(tokenSuffix) && !keep.has(entry)))
        .map((entry) => unlink(join(this.directory, entry)).catch(() => undefined)),
    );
  }
}
