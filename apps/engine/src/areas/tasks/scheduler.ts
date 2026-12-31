import { nextRunAfter } from "@polen/shared";
import type { TaskExecutor } from "./executor.ts";
import type { TaskStore } from "./store.ts";

export const lateAfterMs = 5 * 60_000;
const longestSleepMs = 60_000;
const wakeMarginMs = 25;

export class TaskScheduler {
  private readonly store: TaskStore;
  private readonly executor: TaskExecutor;
  private readonly now: () => number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticking: Promise<void> | null = null;
  private again = false;
  private running = false;

  constructor(options: { store: TaskStore; executor: TaskExecutor; now: () => number }) {
    this.store = options.store;
    this.executor = options.executor;
    this.now = options.now;
  }

  start(): void {
    this.running = true;
    void this.tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  wake(): void {
    if (this.running) void this.tick();
  }

  tick(): Promise<void> {
    if (this.ticking) {
      this.again = true;
      return this.ticking;
    }
    this.ticking = this.runDue()
      .catch(() => undefined)
      .finally(() => {
        this.ticking = null;
        if (this.again) {
          this.again = false;
          void this.tick();
          return;
        }
        void this.arm();
      });
    return this.ticking;
  }

  private async runDue(): Promise<void> {
    const now = this.now();
    for (const task of await this.store.due(new Date(now).toISOString())) {
      const scheduledFor = task.nextRunAt;
      if (!scheduledFor) continue;
      const next = nextRunAfter(task.schedule, task.timeZone, now);
      await this.store.update(
        task.id,
        {
          nextRunAt: next === null ? null : new Date(next).toISOString(),
          ...(next === null ? { status: "finished" } : {}),
        },
        new Date(now).toISOString(),
      );
      const trigger = now - Date.parse(scheduledFor) > lateAfterMs ? "catch_up" : "schedule";
      await this.executor.start(task, trigger, scheduledFor).catch(() => undefined);
    }
  }

  private async arm(): Promise<void> {
    if (!this.running) return;
    const earliest = await this.store.earliestNextRun().catch(() => null);
    const untilEarliest = earliest ? Date.parse(earliest) - this.now() : longestSleepMs;
    const wait = Math.min(Math.max(untilEarliest, 0), longestSleepMs) + wakeMarginMs;
    if (this.timer) clearTimeout(this.timer);
    if (!this.running) return;
    this.timer = setTimeout(() => void this.tick(), wait);
    this.timer.unref?.();
  }
}
