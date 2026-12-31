import { AppEvent, AppList, appHostHeaders, type AppDesktopHost, type InstalledApp } from "@polen/shared";
import { ServerEventParser } from "./server-events.ts";

export type SessionFetch = (url: string, init: RequestInit) => Promise<Response>;

export type CompanyAppsOptions = {
  origin: string;
  desktop: AppDesktopHost;
  fetch: SessionFetch;
  onEvent: (event: AppEvent) => void;
  onConnected: () => void;
  retry?: { firstMs: number; maxMs: number };
  silenceMs?: number;
  listTimeoutMs?: number;
};

export const installedAppsPath = "/api/apps";
export const appEventsPath = "/api/apps/events";

const defaultRetry = { firstMs: 1_000, maxMs: 30_000 };
const defaultSilenceMs = 45_000;
const defaultListTimeoutMs = 15_000;

export function parseAppEvent(data: string): AppEvent | null {
  try {
    const event = AppEvent.safeParse(JSON.parse(data));
    return event.success ? event.data : null;
  } catch {
    return null;
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

function deliver(handler: () => void): void {
  try {
    handler();
  } catch {
    return;
  }
}

export class CompanyApps {
  private readonly options: CompanyAppsOptions;
  private running: AbortController | null = null;

  constructor(options: CompanyAppsOptions) {
    this.options = options;
  }

  get origin(): string {
    return this.options.origin;
  }

  get active(): boolean {
    return this.running !== null;
  }

  async list(): Promise<InstalledApp[]> {
    const timeout = AbortSignal.timeout(this.options.listTimeoutMs ?? defaultListTimeoutMs);
    const response = await this.options.fetch(
      `${this.options.origin}${installedAppsPath}`,
      this.request("application/json", timeout),
    );
    if (!response.ok) throw new Error(`The company server answered ${response.status} for the installed apps`);
    return AppList.parse(await response.json()).apps;
  }

  setActive(active: boolean): void {
    if (active && !this.running) {
      const running = new AbortController();
      this.running = running;
      void this.follow(running.signal);
    } else if (!active && this.running) {
      this.running.abort();
      this.running = null;
    }
  }

  stop(): void {
    this.setActive(false);
  }

  private request(accept: string, signal: AbortSignal): RequestInit {
    return {
      headers: { accept, ...appHostHeaders(this.options.desktop) },
      credentials: "include",
      redirect: "error",
      signal,
    };
  }

  private async follow(signal: AbortSignal): Promise<void> {
    const { firstMs, maxMs } = this.options.retry ?? defaultRetry;
    let delay = firstMs;
    while (!signal.aborted) {
      const connected = await this.listen(signal);
      if (signal.aborted) return;
      if (connected) delay = firstMs;
      await pause(delay, signal);
      if (!connected) delay = Math.min(delay * 2, maxMs);
    }
  }

  private async listen(signal: AbortSignal): Promise<boolean> {
    const connection = new AbortController();
    const abort = () => connection.abort();
    signal.addEventListener("abort", abort, { once: true });
    const silenceMs = this.options.silenceMs ?? defaultSilenceMs;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
      clearTimeout(quiet);
      quiet = setTimeout(abort, silenceMs);
    };
    let connected = false;
    try {
      heard();
      const response = await this.options.fetch(
        `${this.options.origin}${appEventsPath}`,
        this.request("text/event-stream", connection.signal),
      );
      const body = response.body;
      const streams = (response.headers.get("content-type") ?? "").startsWith("text/event-stream");
      if (!response.ok || !body || !streams) {
        await body?.cancel().catch(() => undefined);
        return false;
      }
      const reader = body.getReader();
      const decoder = new TextDecoder();
      const parser = new ServerEventParser();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) return connected;
        heard();
        for (const message of parser.push(decoder.decode(chunk.value, { stream: true }))) {
          if (message.event === "ready") {
            connected = true;
            deliver(() => this.options.onConnected());
            continue;
          }
          if (message.event !== "message") continue;
          const event = parseAppEvent(message.data);
          if (event) deliver(() => this.options.onEvent(event));
        }
      }
    } catch {
      return connected;
    } finally {
      clearTimeout(quiet);
      signal.removeEventListener("abort", abort);
      connection.abort();
    }
  }
}
