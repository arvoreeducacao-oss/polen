import { computerSchedulePath, type ComputerSchedule } from "@polen/shared";
import { postToGateway, type GatewaySigner } from "./gateway-post.ts";

const reportIntervalMs = 60_000;
const refreshAfterMs = 10 * 60_000;

export class ScheduleReporter {
  private readonly gatewayUrl: string;
  private readonly sign: GatewaySigner;
  private readonly state: () => Promise<ComputerSchedule>;
  private readonly send: typeof fetch;
  private readonly intervalMs: number;
  private readonly now: () => number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastSent: { nextRunAt: string | null; at: number } | null = null;
  private reporting: Promise<void> | null = null;

  constructor(options: {
    gatewayUrl: string;
    sign: GatewaySigner;
    state: () => Promise<ComputerSchedule>;
    send?: typeof fetch;
    intervalMs?: number;
    now?: () => number;
  }) {
    this.gatewayUrl = options.gatewayUrl;
    this.sign = options.sign;
    this.state = options.state;
    this.send = options.send ?? fetch;
    this.intervalMs = options.intervalMs ?? reportIntervalMs;
    this.now = options.now ?? Date.now;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.report().catch(() => undefined), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  report(): Promise<void> {
    this.reporting ??= this.reportNow().finally(() => {
      this.reporting = null;
    });
    return this.reporting;
  }

  private async reportNow(): Promise<void> {
    const schedule = await this.state();
    const last = this.lastSent;
    const unchanged = last !== null && last.nextRunAt === schedule.nextRunAt && this.now() - last.at < refreshAfterMs;
    if (unchanged && !schedule.busy) return;
    const { gatewayUrl, sign, send } = this;
    const response = await postToGateway({ gatewayUrl, sign, send }, computerSchedulePath, schedule);
    if (response.ok) this.lastSent = { nextRunAt: schedule.nextRunAt, at: this.now() };
  }
}
