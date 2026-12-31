import type { Sql } from "@polen/service";
import { agentInSlackThread, enqueueSlackDirect } from "../agent-direct.ts";
import { agentForSlackChannel, type DirectChannel } from "../agent-places.ts";
import { directMessageFrom, enqueueSlackEvent, eventChannelOf, incomingFrom, type SlackAppIdentity } from "./events.ts";
import type { SlackListenerLease } from "./lease.ts";
import type { SlackLinkAccess } from "./link-access.ts";
import { SlackSocketClient, type Schedule, type SocketOpener } from "./socket-mode.ts";

export type SlackListenerApp = SlackAppIdentity & { appToken: string };

const tickMs = 10_000;

export class SlackListener {
  private readonly sql: Sql;
  private readonly lease: SlackListenerLease;
  private readonly app: () => Promise<SlackListenerApp | null>;
  private readonly onQueued: () => void;
  private readonly onDirectMessage: () => void;
  private readonly links: SlackLinkAccess | null;
  private readonly open: SocketOpener | undefined;
  private readonly fetchFn: typeof fetch | undefined;
  private readonly schedule: Schedule | undefined;
  private readonly log: (line: string) => void;
  private client: SlackSocketClient | null = null;
  private clientApp: SlackListenerApp | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking: Promise<void> | null = null;

  constructor(options: {
    sql: Sql;
    lease: SlackListenerLease;
    app: () => Promise<SlackListenerApp | null>;
    onQueued?: () => void;
    onDirectMessage?: () => void;
    links?: SlackLinkAccess | null;
    open?: SocketOpener;
    fetch?: typeof fetch;
    schedule?: Schedule;
    log?: (line: string) => void;
  }) {
    this.sql = options.sql;
    this.lease = options.lease;
    this.app = options.app;
    this.onQueued = options.onQueued ?? (() => undefined);
    this.onDirectMessage = options.onDirectMessage ?? (() => undefined);
    this.links = options.links ?? null;
    this.open = options.open;
    this.fetchFn = options.fetch;
    this.schedule = options.schedule;
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), tickMs);
    this.timer.unref();
    void this.tick();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.ticking;
    this.disconnect();
    await this.lease.release().catch(() => undefined);
  }

  listening(): boolean {
    return this.client?.connected() ?? false;
  }

  tick(): Promise<void> {
    this.ticking ??= this.check().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  private async check(): Promise<void> {
    let app: SlackListenerApp | null;
    try {
      app = await this.app();
    } catch {
      this.log("polen-org: the Slack app settings could not be read");
      return;
    }
    if (!app) {
      this.disconnect();
      await this.lease.release().catch(() => undefined);
      return;
    }
    const holding = await this.lease.hold().catch(() => false);
    if (!holding) {
      this.disconnect();
      return;
    }
    if (this.client && this.clientApp && sameApp(this.clientApp, app)) return;
    this.disconnect();
    const current = app;
    this.clientApp = current;
    this.client = new SlackSocketClient({
      appToken: current.appToken,
      onEvent: (payload) => this.receive(payload, current),
      onInteractive: (payload) => this.interact(payload),
      ...(this.open ? { open: this.open } : {}),
      ...(this.fetchFn ? { fetch: this.fetchFn } : {}),
      ...(this.schedule ? { schedule: this.schedule } : {}),
      log: this.log,
    });
    this.client.start();
  }

  private disconnect(): void {
    this.client?.stop();
    this.client = null;
    this.clientApp = null;
  }

  private async receiveDirect(payload: unknown, app: SlackAppIdentity, direct: DirectChannel): Promise<void> {
    const message = directMessageFrom(payload, app);
    if (!message) return;
    const reply = message.threadTs !== null && message.threadTs !== message.messageTs;
    const wanted =
      message.mentionsBot ||
      (direct.mode === "all" &&
        (!reply ||
          (await agentInSlackThread(
            this.sql,
            direct.agentId,
            message.channelId,
            message.threadTs ?? message.messageTs,
          ))));
    if (wanted && (await enqueueSlackDirect(this.sql, direct.agentId, message))) this.onDirectMessage();
  }

  private interact(payload: unknown): void {
    if (!this.links) return;
    this.links.action(payload).catch(() => this.log("polen-org: a Slack button could not be handled"));
  }

  private async receive(payload: unknown, app: SlackAppIdentity): Promise<void> {
    if (this.links?.isLinkShared(payload)) {
      this.links.shared(payload).catch(() => this.log("polen-org: a shared Slack link could not be checked"));
      return;
    }
    const channel = eventChannelOf(payload);
    const direct = channel ? await agentForSlackChannel(this.sql, channel) : null;
    if (direct) {
      await this.receiveDirect(payload, app, direct);
      return;
    }
    const incoming = incomingFrom(payload, app);
    if (!incoming) return;
    if (await enqueueSlackEvent(this.sql, incoming)) this.onQueued();
  }
}

function sameApp(left: SlackListenerApp, right: SlackListenerApp): boolean {
  return left.appToken === right.appToken && left.teamId === right.teamId && left.botUserId === right.botUserId;
}
