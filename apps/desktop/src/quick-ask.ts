import { brand } from "@polen/shared/brand";
import { BrowserWindow, globalShortcut, nativeTheme, screen, shell } from "electron";
import { quickAskFrame, quickAskUrl } from "./quick-ask-frame.ts";

type QuickAskOptions = {
  origin: () => string;
  shellParam: string;
  openInMain: (path: string) => void;
};

const inputCheck = `new Promise((resolve) => {
  const started = Date.now();
  const check = () => {
    if (document.querySelector('[data-el="quick-ask-input"]')) resolve(true);
    else if (Date.now() - started > 10000) resolve(false);
    else setTimeout(check, 100);
  };
  check();
})`;

const enterCall = "window.polenQuickAsk && window.polenQuickAsk.enter()";
const leaveCall = "window.polenQuickAsk && window.polenQuickAsk.leave()";
const leaveLimitMs = 260;

export class QuickAsk {
  private readonly options: QuickAskOptions;
  private readonly frame = quickAskFrame(process.platform);
  private window: BrowserWindow | null = null;
  private windowOrigin = "";
  private visit = 0;
  private leaving = false;
  private accelerator: string | null = null;
  private disposed = false;
  private checking = false;

  constructor(options: QuickAskOptions) {
    this.options = options;
  }

  get registered(): string | null {
    return this.accelerator;
  }

  apply(accelerator: string): boolean {
    if (this.accelerator === accelerator) return true;
    const registered = (() => {
      if (!accelerator) return true;
      try {
        return globalShortcut.register(accelerator, () => this.toggle());
      } catch {
        return false;
      }
    })();
    if (!registered) return false;
    if (this.accelerator) globalShortcut.unregister(this.accelerator);
    this.accelerator = accelerator || null;
    return true;
  }

  toggle(): void {
    const window = this.ensureWindow();
    if (window.isVisible() && window.isFocused() && !this.leaving) {
      void this.hide(window);
      return;
    }
    this.show();
  }

  prepare(): void {
    if (this.accelerator && !this.disposed) this.ensureWindow();
  }

  show(): BrowserWindow {
    const window = this.ensureWindow();
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const { x, y, width, height } = display.workArea;
    const [windowWidth = this.frame.width] = window.getSize();
    window.setPosition(
      Math.round(x + (width - windowWidth) / 2),
      Math.round(y + height * 0.22) - this.frame.cardOffset,
    );
    this.visit += 1;
    this.leaving = false;
    window.show();
    window.focus();
    void window.webContents.executeJavaScript(enterCall).catch(() => undefined);
    return window;
  }

  async opensForCheck(): Promise<boolean> {
    this.checking = true;
    try {
      const window = this.show();
      if (window.webContents.isLoading()) {
        await new Promise<void>((resolve) => window.webContents.once("did-finish-load", () => resolve()));
      }
      const found: unknown = await window.webContents.executeJavaScript(inputCheck);
      return found === true;
    } finally {
      this.checking = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.accelerator) globalShortcut.unregister(this.accelerator);
    this.accelerator = null;
    this.discard();
  }

  private discard(): void {
    const window = this.window;
    this.window = null;
    this.leaving = false;
    window?.destroy();
  }

  private async hide(window: BrowserWindow): Promise<void> {
    if (this.leaving || !window.isVisible()) return;
    this.leaving = true;
    const visit = this.visit;
    await Promise.race([
      window.webContents.executeJavaScript(leaveCall).catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, leaveLimitMs)),
    ]);
    if (visit !== this.visit) return;
    this.leaving = false;
    if (!window.isDestroyed()) window.hide();
  }

  private ensureWindow(): BrowserWindow {
    const origin = this.options.origin();
    if (this.window && !this.window.isDestroyed() && this.windowOrigin === origin) return this.window;
    this.discard();
    const window = new BrowserWindow({
      width: this.frame.width,
      height: this.frame.height,
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: brand.name,
      ...(this.frame.floating
        ? { transparent: true, hasShadow: false, backgroundColor: "#00000000" }
        : { backgroundColor: nativeTheme.shouldUseDarkColors ? "#171B19" : "#FCFCFB" }),
      ...(process.platform === "darwin" ? { type: "panel" as const } : {}),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
    });
    window.setAlwaysOnTop(true, "floating");
    if (process.platform === "darwin") {
      window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    }
    window.on("blur", () => {
      if (!this.checking) void this.hide(window);
    });
    window.on("close", (event) => {
      if (this.disposed) return;
      event.preventDefault();
      void this.hide(window);
    });
    window.webContents.on("did-fail-load", (_event, _code, _description, _url, mainFrame) => {
      if (!mainFrame || this.window !== window) return;
      const wanted = window.isVisible();
      this.discard();
      if (wanted) this.options.openInMain("/");
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      const target = new URL(url);
      const origin = new URL(this.options.origin());
      if (target.origin === origin.origin && /^\/c\/[\w-]+$/.test(target.pathname)) {
        window.hide();
        this.options.openInMain(target.pathname);
        return;
      }
      if (/^https?:\/\//.test(url) && target.origin !== origin.origin) void shell.openExternal(url);
    });
    void window
      .loadURL(quickAskUrl({ origin, shell: this.options.shellParam, floating: this.frame.floating }))
      .catch(() => undefined);
    this.window = window;
    this.windowOrigin = origin;
    return window;
  }
}
