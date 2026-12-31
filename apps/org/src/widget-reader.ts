import type { Sql } from "@polen/service";
import {
  fillWidget,
  phoneWidgetReadMinutes,
  readingInput,
  type PhoneWidgetProblem,
  type WidgetBoxContent,
  type WidgetClock,
  type WidgetView,
} from "@polen/shared";
import type { OrgCaller } from "./auth.ts";
import { OrgFailure } from "./directory.ts";
import type { FeatureFlags } from "./feature-flags.ts";
import { readForWidget, type ManagedCallDeps } from "./managed-connector-calls.ts";
import { sealWidget } from "./phone-widget-seal.ts";
import { keptRevision, readAgainNow, settleWidget, takeDueWidgets, type DueWidget } from "./phone-widgets.ts";
import type { WidgetPhone, WidgetPhones } from "./widget-phones.ts";

const minuteMs = 60_000;
const leaseMinutes = 5;
const batch = 20;
const atOnce = 4;
const noPhoneMinutes = 5;
const quietPhoneMinutes = 30;
const nightMinutes = 60;
const slowestMinutes = 120;
const phoneQuietAfterMs = 3 * 24 * 60 * minuteMs;
const failuresToStop = 16;

export type WidgetReport = { read: number; waiting: number; failed: number; stopped: number };

type Outcome = keyof WidgetReport;
type Reading = { view: WidgetView } | { problem: PhoneWidgetProblem };

function hourIn(clock: WidgetClock): number {
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone: clock.timeZone, hour: "2-digit", hourCycle: "h23" });
  return Number(hour.format(new Date(clock.now)));
}

function dayIn(clock: WidgetClock, at: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: clock.timeZone, dateStyle: "short" }).format(new Date(at));
}

export function minutesToNextRead(clock: WidgetClock): number {
  const hour = hourIn(clock);
  return hour >= 22 || hour < 6 ? nightMinutes : phoneWidgetReadMinutes;
}

export function minutesAfterFailure(failures: number): number {
  return Math.min(phoneWidgetReadMinutes * 2 ** Math.max(failures - 1, 0), slowestMinutes);
}

export class WidgetReader {
  private readonly sql: Sql;
  private readonly calls: ManagedCallDeps;
  private readonly phones: WidgetPhones;
  private readonly featureFlags: FeatureFlags;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;
  private again = false;

  constructor(options: {
    sql: Sql;
    calls: ManagedCallDeps;
    phones: WidgetPhones;
    featureFlags: FeatureFlags;
    now?: () => number;
    log?: (line: string) => void;
  }) {
    this.sql = options.sql;
    this.calls = options.calls;
    this.phones = options.phones;
    this.featureFlags = options.featureFlags;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
  }

  start(intervalMs = 30_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.kick(), intervalMs);
    this.timer.unref();
    this.kick();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.again = false;
    await this.running;
  }

  kick(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.readDue()
      .then(() => undefined)
      .catch(() => this.log("polen-org: the widget reader could not run"))
      .finally(() => {
        this.running = null;
        if (!this.again) return;
        this.again = false;
        this.kick();
      });
  }

  async readDue(): Promise<WidgetReport> {
    const report: WidgetReport = { read: 0, waiting: 0, failed: 0, stopped: 0 };
    for (;;) {
      const due = await takeDueWidgets(this.sql, new Date(this.now()), batch, leaseMinutes);
      if (due.length === 0) return report;
      const phones = await this.phones.phonesOf([...new Set(due.map((widget) => widget.email))]);
      const queue = [...due];
      const worker = async () => {
        for (let widget = queue.shift(); widget; widget = queue.shift()) {
          const mine = phones.filter((phone) => phone.email === widget.email);
          report[await this.readOne(widget, mine).catch(() => "failed" as const)] += 1;
        }
      };
      await Promise.all(Array.from({ length: atOnce }, worker));
      if (due.length < batch) return report;
    }
  }

  private inMinutes(minutes: number): Date {
    return new Date(this.now() + minutes * minuteMs);
  }

  private async readOne(widget: DueWidget, phones: readonly WidgetPhone[]): Promise<Outcome> {
    if (!widget.active) return this.stopWith(widget, phones, "no_access");
    const features = await this.featureFlags.enabledFor({ email: widget.email });
    if (!features.includes("phone-widgets")) {
      await settleWidget(this.sql, widget, { at: this.inMinutes(quietPhoneMinutes) });
      return "waiting";
    }
    const used = phones.filter(
      (phone) => phone.readAt === null || this.now() - Date.parse(phone.readAt) < phoneQuietAfterMs,
    );
    if (used.length === 0) {
      await settleWidget(this.sql, widget, {
        at: this.inMinutes(phones.length === 0 ? noPhoneMinutes : quietPhoneMinutes),
      });
      return "waiting";
    }
    const clock = { now: this.now(), timeZone: widget.time_zone, locale: widget.locale };
    const reading = await this.read(widget, clock);
    if ("view" in reading) return this.deliver(widget, used, reading.view, clock);
    if (reading.problem === "no_access") return this.stopWith(widget, phones, "no_access");
    return this.failWith(widget, phones, reading.problem);
  }

  private async read(widget: DueWidget, clock: WidgetClock): Promise<Reading> {
    const caller: OrgCaller = {
      personId: widget.person_id,
      email: widget.email,
      name: widget.name,
      role: "member",
      device: { kind: "service", name: "org" },
      agentId: null,
    };
    const readToday = widget.read_at !== null && dayIn(clock, clock.now) === dayIn(clock, widget.read_at.getTime());
    try {
      const answer = await readForWidget(
        this.calls,
        widget.connector_id,
        caller,
        { tool: widget.tool, arguments: readingInput(widget.recipe, clock) },
        (outcome) => outcome === "refused" || (outcome === "ok" ? !readToday : widget.failures === 0),
      );
      if (answer.isError) return { problem: "unavailable" };
      const { view } = fillWidget(widget.recipe, answer.output, clock);
      return view ? { view } : { problem: "changed" };
    } catch (error) {
      const refused = error instanceof OrgFailure && (error.status === 403 || error.status === 404);
      return { problem: refused ? "no_access" : "unavailable" };
    }
  }

  private async deliver(
    widget: DueWidget,
    phones: readonly WidgetPhone[],
    view: WidgetView,
    clock: WidgetClock,
  ): Promise<Outcome> {
    try {
      await this.send(widget, phones, { state: "active", problem: null, view });
    } catch {
      await settleWidget(this.sql, widget, { at: this.inMinutes(noPhoneMinutes) });
      return "failed";
    }
    await settleWidget(this.sql, widget, {
      at: this.inMinutes(minutesToNextRead(clock)),
      readAt: new Date(clock.now),
      failures: 0,
      problem: null,
    });
    return "read";
  }

  private async failWith(
    widget: DueWidget,
    phones: readonly WidgetPhone[],
    problem: PhoneWidgetProblem,
  ): Promise<Outcome> {
    const failures = widget.failures + 1;
    if (failures >= failuresToStop) return this.stopWith(widget, phones, problem);
    await settleWidget(this.sql, widget, {
      at: this.inMinutes(minutesAfterFailure(failures)),
      failures,
      problem,
    });
    return "failed";
  }

  private async stopWith(
    widget: DueWidget,
    phones: readonly WidgetPhone[],
    problem: PhoneWidgetProblem,
  ): Promise<Outcome> {
    await settleWidget(this.sql, widget, { at: this.inMinutes(slowestMinutes), problem, stopped: true });
    await this.send(widget, phones, { state: "stopped", problem, view: null }).catch(() => undefined);
    return "stopped";
  }

  private async send(
    widget: DueWidget,
    phones: readonly WidgetPhone[],
    shown: Pick<WidgetBoxContent, "state" | "problem" | "view">,
  ): Promise<void> {
    if (phones.length === 0) return;
    const content: WidgetBoxContent = { schemaVersion: 1, id: widget.id, title: widget.recipe.title, ...shown };
    const boxes = phones.map(({ key }) => ({ key, box: sealWidget(key, widget.id, content) }));
    if ((await keptRevision(this.sql, widget.id)) !== widget.revision) return;
    await this.phones.keep(widget.id, widget.email, boxes);
    const now = await keptRevision(this.sql, widget.id);
    if (now === null) await this.phones.forget(widget.id);
    else if (now !== widget.revision) await readAgainNow(this.sql, widget.id);
  }
}
