import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { UserBrowserFailure, UserBrowserPhase } from "@polen/shared";

export const canopyPort = 4664;

export type CanopyLink = { baseUrl: string; token: string };

export type HostLauncher = { nodePath: string; nodeEnv: Record<string, string> };

export type CanopyModules = {
  startDaemon: (options: {
    port: number;
    bind: string;
    cdpUrl: null;
    dataDir: string;
  }) => Promise<{ token: string; close: () => Promise<void> }>;
  installNativeHost: (options: {
    cliPath: string;
    nodePath: string;
    nodeEnv: Record<string, string>;
    dataDir?: string;
    port?: number;
  }) => { installed: boolean; browsers: string[] };
  cliPath: string;
};

export type DaemonView = {
  phase: UserBrowserPhase;
  shared: boolean;
  browser: string | null;
  failure: UserBrowserFailure | null;
};

export type CanopyDaemonOptions = {
  launcher: HostLauncher;
  dataDir?: string;
  port?: number;
  load?: () => Promise<CanopyModules>;
  fetch?: typeof fetch;
  warn?: (message: string) => void;
};

const CanopyStatus = z.object({
  connected: z.boolean(),
  mode: z.string(),
  browser: z.string().nullable(),
});

export function unpackedPath(path: string): string {
  const unpacked = path.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
  return unpacked !== path && existsSync(unpacked) ? unpacked : path;
}

const canopyModules = { daemon: "@arvoretech/canopy/daemon", host: "@arvoretech/canopy/native-host" };

function exported<T>(module: unknown, name: string): T {
  const value = typeof module === "object" && module !== null ? Reflect.get(module, name) : undefined;
  if (typeof value !== "function") throw new Error(`canopy_missing_${name}`);
  return value as T;
}

export async function loadCanopy(): Promise<CanopyModules> {
  const [daemon, host]: unknown[] = await Promise.all([import(canopyModules.daemon), import(canopyModules.host)]);
  const packageFile = createRequire(import.meta.url).resolve("@arvoretech/canopy/package.json");
  return {
    startDaemon: exported<CanopyModules["startDaemon"]>(daemon, "startDaemon"),
    installNativeHost: exported<CanopyModules["installNativeHost"]>(host, "installNativeHost"),
    cliPath: unpackedPath(join(dirname(packageFile), "bin", "canopy.js")),
  };
}

function addressInUse(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EADDRINUSE";
}

export class CanopyDaemon {
  private readonly dataDir: string;
  private readonly port: number;
  private readonly baseUrl: string;
  private readonly fetcher: typeof fetch;
  private own: { token: string; close: () => Promise<void> } | null = null;
  private starting: Promise<CanopyLink | null> | null = null;
  private failure: UserBrowserFailure | null = null;
  private shared = false;
  private readonly options: CanopyDaemonOptions;

  constructor(options: CanopyDaemonOptions) {
    this.options = options;
    this.dataDir = options.dataDir ?? join(homedir(), ".canopy");
    this.port = options.port ?? canopyPort;
    this.baseUrl = `http://127.0.0.1:${this.port}`;
    this.fetcher = options.fetch ?? fetch;
  }

  ensure(): Promise<CanopyLink | null> {
    if (this.own) return Promise.resolve({ baseUrl: this.baseUrl, token: this.own.token });
    this.starting ??= this.start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  async view(): Promise<DaemonView> {
    if (this.starting) return { phase: "starting", shared: false, browser: null, failure: null };
    const link = await this.ensure();
    if (!link) return { phase: "failed", shared: false, browser: null, failure: this.failure ?? "start_failed" };
    const status = await this.extensionStatus(link);
    if (status?.connected) return { phase: "ready", shared: this.shared, browser: status.browser, failure: null };
    return { phase: "waiting_for_extension", shared: this.shared, browser: null, failure: null };
  }

  async stop(): Promise<void> {
    const own = this.own;
    this.own = null;
    this.shared = false;
    await own?.close();
  }

  private savedToken(): string {
    try {
      return readFileSync(join(this.dataDir, "token"), "utf8").trim();
    } catch {
      return "";
    }
  }

  private async probe(token: string): Promise<"canopy" | "other" | "nothing"> {
    try {
      const response = await this.fetcher(`${this.baseUrl}/status`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(1500),
      });
      await response.body?.cancel();
      return response.ok && token ? "canopy" : "other";
    } catch {
      return "nothing";
    }
  }

  private async start(): Promise<CanopyLink | null> {
    const token = this.savedToken();
    const found = await this.probe(token);
    if (found === "canopy") {
      this.shared = true;
      this.failure = null;
      return { baseUrl: this.baseUrl, token };
    }
    if (found === "other") {
      this.failure = "port_taken";
      return null;
    }
    try {
      const canopy = await (this.options.load ?? loadCanopy)();
      const started = await canopy.startDaemon({
        port: this.port,
        bind: "127.0.0.1",
        cdpUrl: null,
        dataDir: this.dataDir,
      });
      this.own = started;
      this.shared = false;
      this.failure = null;
      this.registerHost(canopy);
      return { baseUrl: this.baseUrl, token: started.token };
    } catch (error) {
      this.failure = addressInUse(error) ? "port_taken" : "start_failed";
      return null;
    }
  }

  private registerHost(canopy: CanopyModules): void {
    try {
      canopy.installNativeHost({
        cliPath: canopy.cliPath,
        nodePath: this.options.launcher.nodePath,
        nodeEnv: this.options.launcher.nodeEnv,
        ...(this.options.dataDir ? { dataDir: this.dataDir } : {}),
        ...(this.port === canopyPort ? {} : { port: this.port }),
      });
    } catch (error) {
      this.options.warn?.(`The browser bridge could not register with the browsers: ${String(error)}`);
    }
  }

  private async extensionStatus(link: CanopyLink): Promise<z.infer<typeof CanopyStatus> | null> {
    try {
      const response = await this.fetcher(`${link.baseUrl}/status`, {
        headers: { authorization: `Bearer ${link.token}` },
        signal: AbortSignal.timeout(1500),
      });
      if (!response.ok) return null;
      const parsed = CanopyStatus.safeParse(await response.json());
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
}
