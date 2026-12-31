import { brand } from "@polen/shared/brand";
import { BrowserWindow, nativeTheme } from "electron";

export type AppWindowLoadFailure = { url: string; errorCode: number; mainFrame: boolean };

type AppWindowsOptions = {
  origin: () => string;
  shellParam: string;
  keepInside: (window: BrowserWindow) => void;
  keepsRunning: (appId: string) => boolean;
  unreachablePage: (failure: AppWindowLoadFailure) => string | null;
  isRetry: (url: string) => boolean;
  onChange: () => void;
};

export function appWindowPath(appId: string, shellParam: string): string {
  return `/apps/${encodeURIComponent(appId)}?shell=${shellParam}`;
}

export class AppWindows {
  private readonly options: AppWindowsOptions;
  private readonly windows = new Map<string, BrowserWindow>();

  constructor(options: AppWindowsOptions) {
    this.options = options;
  }

  get openIds(): string[] {
    return [...this.windows.keys()];
  }

  open(appId: string): BrowserWindow {
    const existing = this.windows.get(appId);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return existing;
    }
    const window = new BrowserWindow({
      width: 640,
      height: 520,
      minWidth: 360,
      minHeight: 280,
      show: false,
      title: brand.name,
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#121514" : "#F5F6F5",
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
    });
    this.windows.set(appId, window);
    const appUrl = () => `${this.options.origin()}${appWindowPath(appId, this.options.shellParam)}`;
    window.once("ready-to-show", () => window.show());
    window.on("close", (event) => {
      if (this.windows.get(appId) !== window || !this.options.keepsRunning(appId)) return;
      event.preventDefault();
      window.hide();
    });
    window.on("closed", () => {
      if (this.windows.get(appId) === window) this.windows.delete(appId);
      this.options.onChange();
    });
    this.options.keepInside(window);
    window.webContents.on("did-fail-load", (_event, errorCode, _description, url, mainFrame) => {
      const page = this.options.unreachablePage({ url, errorCode, mainFrame });
      if (page) void window.loadURL(page);
    });
    window.webContents.on("will-navigate", (event, url) => {
      if (!this.options.isRetry(url)) return;
      event.preventDefault();
      void window.loadURL(appUrl());
    });
    void window.loadURL(appUrl());
    this.options.onChange();
    return window;
  }

  setAlwaysOnTop(appId: string, on: boolean): void {
    const window = this.windows.get(appId);
    if (window && !window.isDestroyed()) window.setAlwaysOnTop(on, "floating");
  }

  close(appId: string): void {
    const window = this.windows.get(appId);
    this.windows.delete(appId);
    if (window && !window.isDestroyed()) window.close();
  }

  closeAll(): void {
    for (const appId of this.openIds) this.close(appId);
  }

  dispose(): void {
    for (const window of this.windows.values()) if (!window.isDestroyed()) window.destroy();
    this.windows.clear();
  }
}
