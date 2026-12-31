import { z } from "zod";

export const slackApiOrigin = "https://slack.com";
const openTimeoutMs = 10_000;
const firstRetryMs = 1_000;
const lastRetryMs = 60_000;
const maxFrameChars = 1_000_000;

export type SocketHandlers = { onMessage: (text: string) => void; onClose: () => void };
export type SlackSocket = { send: (text: string) => void; close: () => void };
export type SocketOpener = (url: string, handlers: SocketHandlers) => SlackSocket;
export type Schedule = (work: () => void, delayMs: number) => () => void;

export class SlackApiError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`slack_${code}`);
    this.code = code;
  }
}

const OpenAnswer = z.object({
  ok: z.boolean(),
  url: z.string().max(2048).optional(),
  error: z.string().max(64).optional(),
});

const Frame = z.object({
  type: z.string().max(64),
  envelope_id: z.string().max(200).optional(),
  payload: z.unknown().optional(),
  reason: z.string().max(64).optional(),
});

export const openWebSocket: SocketOpener = (url, handlers) => {
  const socket = new WebSocket(url);
  socket.addEventListener("message", (event) => {
    if (typeof event.data === "string") handlers.onMessage(event.data);
  });
  socket.addEventListener("close", () => handlers.onClose());
  socket.addEventListener("error", () => socket.close());
  return {
    send: (text) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(text);
    },
    close: () => socket.close(),
  };
};

const defaultSchedule: Schedule = (work, delayMs) => {
  const timer = setTimeout(work, delayMs);
  timer.unref();
  return () => clearTimeout(timer);
};

export function socketAddressAllowed(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === "wss:" && !url.username && !url.password && url.hostname.endsWith(".slack.com");
  } catch {
    return false;
  }
}

export async function openSocketAddress(appToken: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const response = await fetchFn(`${slackApiOrigin}/api/apps.connections.open`, {
    method: "POST",
    headers: { authorization: `Bearer ${appToken}`, "content-type": "application/x-www-form-urlencoded" },
    redirect: "error",
    signal: AbortSignal.timeout(openTimeoutMs),
  });
  const parsed = OpenAnswer.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new SlackApiError("invalid_answer");
  if (!parsed.data.ok || !parsed.data.url) throw new SlackApiError(parsed.data.error ?? "refused");
  if (!socketAddressAllowed(parsed.data.url)) throw new SlackApiError("invalid_address");
  return parsed.data.url;
}

export class SlackSocketClient {
  private readonly appToken: string;
  private readonly onEvent: (payload: unknown) => Promise<void>;
  private readonly onInteractive: (payload: unknown) => void;
  private readonly open: SocketOpener;
  private readonly fetchFn: typeof fetch;
  private readonly schedule: Schedule;
  private readonly log: (line: string) => void;
  private socket: SlackSocket | null = null;
  private cancelRetry: (() => void) | null = null;
  private retryMs = firstRetryMs;
  private stopped = true;
  private generation = 0;

  constructor(options: {
    appToken: string;
    onEvent: (payload: unknown) => Promise<void>;
    onInteractive?: (payload: unknown) => void;
    open?: SocketOpener;
    fetch?: typeof fetch;
    schedule?: Schedule;
    log?: (line: string) => void;
  }) {
    this.appToken = options.appToken;
    this.onEvent = options.onEvent;
    this.onInteractive = options.onInteractive ?? (() => undefined);
    this.open = options.open ?? openWebSocket;
    this.fetchFn = options.fetch ?? fetch;
    this.schedule = options.schedule ?? defaultSchedule;
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.generation += 1;
    this.cancelRetry?.();
    this.cancelRetry = null;
    this.socket?.close();
    this.socket = null;
  }

  connected(): boolean {
    return this.socket !== null;
  }

  private async connect(): Promise<void> {
    const generation = ++this.generation;
    this.cancelRetry = null;
    let address: string;
    try {
      address = await openSocketAddress(this.appToken, this.fetchFn);
    } catch (error) {
      const code = error instanceof SlackApiError ? error.code : "unreachable";
      this.log(`polen-org: the Slack connection did not open (${code})`);
      this.retryLater(generation);
      return;
    }
    if (this.stopped || generation !== this.generation) return;
    this.socket = this.open(address, {
      onMessage: (text) => void this.receive(text, generation),
      onClose: () => {
        if (generation !== this.generation) return;
        this.socket = null;
        this.retryLater(generation);
      },
    });
  }

  private retryLater(generation: number): void {
    if (this.stopped || generation !== this.generation) return;
    const delay = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, lastRetryMs);
    this.cancelRetry = this.schedule(() => void this.connect(), delay);
  }

  private reconnectNow(generation: number): void {
    if (this.stopped || generation !== this.generation) return;
    const previous = this.socket;
    this.socket = null;
    this.generation += 1;
    previous?.close();
    void this.connect();
  }

  private async receive(text: string, generation: number): Promise<void> {
    if (text.length > maxFrameChars) return;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return;
    }
    const frame = Frame.safeParse(raw);
    if (!frame.success) return;
    if (frame.data.type === "hello") {
      this.retryMs = firstRetryMs;
      return;
    }
    if (frame.data.type === "disconnect") {
      if (frame.data.reason === "link_disabled") {
        this.log("polen-org: Slack turned Socket Mode off for this app");
        this.stop();
        return;
      }
      this.reconnectNow(generation);
      return;
    }
    const envelopeId = frame.data.envelope_id;
    if (!envelopeId) return;
    if (frame.data.type === "events_api") {
      try {
        await this.onEvent(frame.data.payload);
      } catch {
        this.log("polen-org: a Slack event could not be queued");
        return;
      }
    }
    if (generation === this.generation) this.socket?.send(JSON.stringify({ envelope_id: envelopeId }));
    if (frame.data.type === "interactive") this.onInteractive(frame.data.payload);
  }
}
