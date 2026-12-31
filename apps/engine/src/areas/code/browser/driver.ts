import { spawn } from "node:child_process";
import { chmod, mkdir, rename, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import type { Browser, BrowserContext, Download, Page } from "playwright-core";
import { ElementInfo, PageSnapshot, describeExpression, refSelector, snapshotExpression } from "./page-script.ts";
import type { BrowserProxy } from "./proxy.ts";

export type BrowserFailure = "not_installed" | "blocked" | "unreachable" | "not_found" | "too_many" | "failed";

export class BrowserError extends Error {
  readonly failure: BrowserFailure;
  readonly detail: string;

  constructor(failure: BrowserFailure, detail = "") {
    super(failure);
    this.name = "BrowserError";
    this.failure = failure;
    this.detail = detail;
  }
}

export type SavedDownload = { name: string; size: number };

export type DriverOptions = {
  browsersPath: string;
  proxy: BrowserProxy;
  saveDownload: (conversationId: string, download: { name: string; path: string; size: number }) => Promise<string>;
  executablePath?: string;
  profileFor?: (conversationId: string) => Promise<string | null>;
  idleMs?: number;
  maxSessions?: number;
  maxTabs?: number;
};

type Session = {
  context: BrowserContext;
  page: Page;
  lastUsed: number;
  downloads: Promise<SavedDownload | null>[];
  profile: string | null;
};

export const maxDownloadBytes = 200 * 1024 * 1024;
const actionTimeoutMs = 10_000;
const navigationTimeoutMs = 30_000;
const snapshotChars = 8_000;

const featuresPlaywrightDisables = [
  "AvoidUnnecessaryBeforeUnloadCheckSync",
  "DestroyProfileOnBrowserClose",
  "HttpsUpgrades",
  "HttpsFirstBalancedModeAutoEnable",
  "LensOverlay",
  "MediaRouter",
  "PaintHolding",
  "ThirdPartyStoragePartitioning",
  "AvoidCorsURLLoaderRestartOnRedirect",
  "TcpPortRandomizationWin",
  "OptimizationHints",
  "NetworkTimeServiceQuerying",
  "AimEnabled",
  "PreconnectToSearch",
  "msForceBrowserSignIn",
  "msEdgeUpdateLaunchServicesPreferredVersion",
];

const featureThatHangsBehindAnAuthenticatedProxy = "AcceptCHFrame";

const launchArgs = [
  `--disable-features=${[...featuresPlaywrightDisables, featureThatHangsBehindAnAuthenticatedProxy].join(",")}`,
  "--disable-quic",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--proxy-bypass-list=<-loopback>",
  "--disable-dev-shm-usage",
  "--no-first-run",
  "--no-default-browser-check",
];

export class BrowserDriver {
  private readonly options: DriverOptions;
  private browser: Promise<Browser> | null = null;
  private userAgent: string | null = null;
  private readonly sessions = new Map<string, Session>();
  private readonly opening = new Map<string, Promise<Session>>();
  private readonly timer: NodeJS.Timeout;

  constructor(options: DriverOptions) {
    this.options = options;
    this.timer = setInterval(() => void this.closeIdle(), 60_000);
    this.timer.unref();
  }

  private get idleMs(): number {
    return this.options.idleMs ?? 10 * 60_000;
  }

  private async playwright() {
    process.env.PLAYWRIGHT_BROWSERS_PATH ??= this.options.browsersPath;
    return import("playwright-core");
  }

  private async launch(): Promise<Browser> {
    try {
      return await this.launchOnce();
    } catch (error) {
      if (!(error instanceof BrowserError) || error.failure !== "not_installed" || this.options.executablePath)
        throw error;
      await this.install();
      return this.launchOnce();
    }
  }

  private async launchOnce(): Promise<Browser> {
    const { chromium } = await this.playwright();
    try {
      const browser = await chromium.launch({
        headless: true,
        args: launchArgs,
        proxy: { server: `http://127.0.0.1:${this.options.proxy.port}` },
        ...(this.options.executablePath ? { executablePath: this.options.executablePath } : {}),
      });
      browser.on("disconnected", () => {
        this.browser = null;
        this.userAgent = null;
        this.sessions.clear();
      });
      return browser;
    } catch (error) {
      this.browser = null;
      if (error instanceof Error && /Executable doesn't exist|playwright install/i.test(error.message)) {
        throw new BrowserError("not_installed");
      }
      throw new BrowserError("failed");
    }
  }

  private async probeUserAgent(browser: Browser): Promise<string> {
    const probe = await browser.newContext();
    try {
      const page = await probe.newPage();
      const agent: unknown = await page.evaluate("navigator.userAgent");
      return String(agent).replace("HeadlessChrome", "Chrome");
    } finally {
      await probe.close().catch(() => undefined);
    }
  }

  async install(onProgress: (line: string) => void = () => undefined): Promise<void> {
    const require = createRequire(import.meta.url);
    const cli = join(require.resolve("playwright-core/package.json"), "..", "cli.js").replace(
      `${sep}app.asar${sep}`,
      `${sep}app.asar.unpacked${sep}`,
    );
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [cli, "install", "chromium-headless-shell"], {
        env: {
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "",
          PLAYWRIGHT_BROWSERS_PATH: this.options.browsersPath,
          ELECTRON_RUN_AS_NODE: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const report = (chunk: Buffer) => {
        for (const line of chunk.toString().split(/\r|\n/)) if (line.trim()) onProgress(line.trim());
      };
      child.stdout.on("data", report);
      child.stderr.on("data", report);
      child.on("error", reject);
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new BrowserError("not_installed"))));
    });
  }

  private async session(conversationId: string): Promise<Session> {
    const found = this.sessions.get(conversationId);
    if (found && !found.page.isClosed()) {
      found.lastUsed = Date.now();
      return found;
    }
    const running = this.opening.get(conversationId);
    if (running) return running;
    const job = this.openSession(conversationId).finally(() => this.opening.delete(conversationId));
    this.opening.set(conversationId, job);
    return job;
  }

  private async openSession(conversationId: string): Promise<Session> {
    if (this.sessions.size >= (this.options.maxSessions ?? 3)) {
      const oldest = [...this.sessions.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (oldest) await this.close(oldest[0]);
    }
    this.browser ??= this.launch();
    const browser = await this.browser;
    this.userAgent ??= await this.probeUserAgent(browser);
    const profile = (await this.options.profileFor?.(conversationId).catch(() => null)) ?? null;
    const saved = profile && (await stat(profile).catch(() => null)) ? profile : null;
    const context = await browser.newContext({
      ...(saved ? { storageState: saved } : {}),
      acceptDownloads: true,
      viewport: { width: 1280, height: 800 },
      serviceWorkers: "block",
      proxy: {
        server: `http://127.0.0.1:${this.options.proxy.port}`,
        ...this.options.proxy.credentials(conversationId),
      },
      userAgent: this.userAgent,
    });
    context.setDefaultTimeout(actionTimeoutMs);
    context.setDefaultNavigationTimeout(navigationTimeoutMs);
    const page = await context.newPage();
    const session: Session = { context, page, lastUsed: Date.now(), downloads: [], profile };
    const watch = (target: Page) => {
      target.on("download", (download) => {
        session.downloads.push(this.keepDownload(conversationId, download));
      });
    };
    watch(page);
    context.on("page", (opened) => {
      watch(opened);
      if (context.pages().length > (this.options.maxTabs ?? 3)) {
        void opened.close();
        return;
      }
      session.page = opened;
    });
    this.sessions.set(conversationId, session);
    return session;
  }

  private async keepDownload(conversationId: string, download: Download): Promise<SavedDownload | null> {
    const path = await download.path().catch(() => null);
    if (!path) return null;
    const size = (await stat(path).catch(() => null))?.size ?? 0;
    if (size > maxDownloadBytes) {
      await download.delete().catch(() => undefined);
      return null;
    }
    const name = await this.options.saveDownload(conversationId, { name: download.suggestedFilename(), path, size });
    await download.delete().catch(() => undefined);
    return { name, size };
  }

  async open(conversationId: string, url: string): Promise<PageSnapshot> {
    const session = await this.session(conversationId);
    try {
      await session.page.goto(url, { waitUntil: "domcontentloaded" });
    } catch (error) {
      const blocked = this.options.proxy.lastBlocked(conversationId);
      if (blocked && Date.now() - blocked.at < 15_000) throw new BrowserError("blocked", blocked.host);
      if (error instanceof Error && /Download is starting/i.test(error.message)) return this.snapshot(conversationId);
      throw new BrowserError("unreachable", new URL(url).host);
    }
    await this.keep(session);
    return this.snapshot(conversationId);
  }

  async snapshot(conversationId: string, maxChars = snapshotChars): Promise<PageSnapshot> {
    const session = await this.session(conversationId);
    const raw: unknown = await session.page.evaluate(snapshotExpression(maxChars));
    return { ...PageSnapshot.parse(raw), url: session.page.url() };
  }

  async currentUrl(conversationId: string): Promise<string> {
    return (await this.session(conversationId)).page.url();
  }

  async describe(conversationId: string, ref: string): Promise<ElementInfo> {
    const session = await this.session(conversationId);
    refSelector(ref);
    const raw: unknown = await session.page.evaluate(describeExpression(ref));
    const info = ElementInfo.parse(raw);
    if (!info.found) throw new BrowserError("not_found", ref);
    return info;
  }

  private async settle(page: Page): Promise<void> {
    await page.waitForLoadState("domcontentloaded", { timeout: 5_000 }).catch(() => undefined);
  }

  private async keep(session: Session): Promise<void> {
    if (!session.profile) return;
    const temporary = `${session.profile}.${process.pid}.tmp`;
    try {
      await mkdir(dirname(session.profile), { recursive: true });
      await session.context.storageState({ path: temporary });
      await chmod(temporary, 0o600);
      await rename(temporary, session.profile);
    } catch {
      return;
    }
  }

  async click(conversationId: string, ref: string): Promise<void> {
    const session = await this.session(conversationId);
    await session.page.locator(refSelector(ref)).click();
    await this.settle(session.page);
    await this.keep(session);
  }

  async fill(conversationId: string, ref: string, text: string): Promise<void> {
    const session = await this.session(conversationId);
    await session.page.locator(refSelector(ref)).fill(text);
  }

  async select(conversationId: string, ref: string, values: string[]): Promise<void> {
    const session = await this.session(conversationId);
    await session.page.locator(refSelector(ref)).selectOption(values.map((label) => ({ label })));
  }

  async press(conversationId: string, ref: string | null, key: string): Promise<void> {
    const session = await this.session(conversationId);
    if (ref) await session.page.locator(refSelector(ref)).press(key);
    else await session.page.keyboard.press(key);
    await this.settle(session.page);
    await this.keep(session);
  }

  async back(conversationId: string): Promise<void> {
    const session = await this.session(conversationId);
    await session.page.goBack({ waitUntil: "domcontentloaded" }).catch(() => null);
  }

  async takeDownloads(conversationId: string, waitMs = 1_500): Promise<SavedDownload[]> {
    const session = this.sessions.get(conversationId);
    if (!session) return [];
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    const pending = session.downloads.splice(0);
    const saved = await Promise.all(pending.map((download) => download.catch(() => null)));
    return saved.filter((download): download is SavedDownload => download !== null);
  }

  openConversations(): string[] {
    return [...this.sessions.entries()].filter(([, session]) => !session.page.isClosed()).map(([id]) => id);
  }

  async frame(conversationId: string): Promise<{ image: Buffer; url: string; title: string } | null> {
    const session = this.sessions.get(conversationId);
    if (!session || session.page.isClosed()) return null;
    const image = await session.page.screenshot({ type: "jpeg", quality: 55, timeout: 5_000 }).catch(() => null);
    if (!image) return null;
    return { image, url: session.page.url(), title: await session.page.title().catch(() => "") };
  }

  private liveSession(conversationId: string): Session {
    const session = this.sessions.get(conversationId);
    if (!session || session.page.isClosed()) throw new BrowserError("not_found", conversationId);
    session.lastUsed = Date.now();
    return session;
  }

  async clickAt(conversationId: string, x: number, y: number): Promise<void> {
    const session = this.liveSession(conversationId);
    await session.page.mouse.click(x, y);
    await this.settle(session.page);
    await this.keep(session);
  }

  async typeText(conversationId: string, text: string): Promise<void> {
    await this.liveSession(conversationId).page.keyboard.type(text);
  }

  async pressKey(conversationId: string, key: string): Promise<void> {
    const session = this.liveSession(conversationId);
    await session.page.keyboard.press(key);
    await this.settle(session.page);
    await this.keep(session);
  }

  async scroll(conversationId: string, dy: number): Promise<void> {
    await this.liveSession(conversationId).page.mouse.wheel(0, dy);
  }

  isOpen(conversationId: string): boolean {
    return this.sessions.has(conversationId);
  }

  async close(conversationId: string): Promise<void> {
    const session = this.sessions.get(conversationId);
    this.sessions.delete(conversationId);
    if (session) await this.keep(session);
    await session?.context.close().catch(() => undefined);
  }

  private async closeIdle(): Promise<void> {
    const now = Date.now();
    for (const [conversationId, session] of [...this.sessions.entries()]) {
      if (now - session.lastUsed > this.idleMs) await this.close(conversationId);
    }
    if (this.sessions.size === 0 && this.browser) {
      const browser = this.browser;
      this.browser = null;
      await (await browser.catch(() => null))?.close().catch(() => undefined);
    }
  }

  async shutdown(): Promise<void> {
    clearInterval(this.timer);
    for (const conversationId of [...this.sessions.keys()]) await this.close(conversationId);
    const browser = this.browser;
    this.browser = null;
    await (await browser?.catch(() => null))?.close().catch(() => undefined);
  }
}
