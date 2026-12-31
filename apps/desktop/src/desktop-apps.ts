import type { AppEvent, AppHostSupport, InstalledApp } from "@polen/shared";
import { Menu, Notification, Tray, globalShortcut, nativeImage, type NativeImage } from "electron";
import { shortcutChanges, uninstalledApps, type MenuBarLabels } from "./app-rules.ts";
import type { AppWindows } from "./app-windows.ts";

type DesktopAppsOptions = {
  list: () => Promise<InstalledApp[]>;
  windows: () => AppWindows | null;
  labels: () => Promise<MenuBarLabels>;
  menuBarImage: (app: InstalledApp) => Promise<NativeImage | null>;
  host: () => AppHostSupport;
  shortcuts: AppShortcuts | null;
};

export type AppShortcuts = { sync: (apps: readonly InstalledApp[]) => Promise<void> };

export class DesktopApps {
  private readonly options: DesktopAppsOptions;
  private apps = new Map<string, InstalledApp>();
  private readonly shortcuts = new Map<string, string>();
  private readonly trays = new Map<string, Tray>();
  private readonly titles = new Map<string, string>();
  private readonly notifications = new Set<Notification>();
  private syncing: Promise<void> = Promise.resolve();

  constructor(options: DesktopAppsOptions) {
    this.options = options;
  }

  applyShortcut(appId: string, accelerator: string): boolean {
    const previous = this.shortcuts.get(appId);
    if (previous === accelerator) return true;
    if (!this.register(appId, accelerator)) return false;
    if (previous) globalShortcut.unregister(previous);
    this.shortcuts.set(appId, accelerator);
    return true;
  }

  keepsRunning(appId: string): boolean {
    return this.trays.has(appId);
  }

  sync(): Promise<void> {
    this.syncing = this.syncing.then(() => this.syncNow()).catch(() => undefined);
    return this.syncing;
  }

  handle(event: AppEvent): void {
    if (event.type === "apps.changed") void this.sync();
    else if (event.type === "app.open") this.options.windows()?.open(event.appId);
    else if (event.type === "app.always_on_top") this.options.windows()?.setAlwaysOnTop(event.appId, event.on);
    else if (event.type === "app.menu_bar") void this.menuBar(event.appId, event.title);
    else this.notify(event.appId, event.title, event.body);
  }

  quit(appId: string): void {
    this.removeTray(appId);
    this.options.windows()?.close(appId);
  }

  reset(): Promise<void> {
    this.release();
    this.options.windows()?.closeAll();
    this.apps = new Map();
    return this.sync();
  }

  dispose(): void {
    this.release();
  }

  private release(): void {
    for (const accelerator of this.shortcuts.values()) globalShortcut.unregister(accelerator);
    this.shortcuts.clear();
    for (const appId of [...this.trays.keys()]) this.removeTray(appId);
    for (const notification of this.notifications) notification.close();
    this.notifications.clear();
  }

  private async syncNow(): Promise<void> {
    const list = await this.options.list();
    this.apps = new Map(list.map((app) => [app.id, app]));
    this.applyShortcuts(list);
    const windows = this.options.windows();
    for (const appId of uninstalledApps(list, [...(windows?.openIds ?? []), ...this.trays.keys()])) this.quit(appId);
    for (const appId of this.trays.keys()) await this.refreshTrayMenu(appId);
    await this.options.shortcuts?.sync(list).catch((error: unknown) => {
      console.error(`Could not update the app shortcuts: ${error instanceof Error ? error.message : "unknown"}`);
    });
  }

  private applyShortcuts(list: readonly InstalledApp[]): void {
    const changes = shortcutChanges(this.shortcuts, list);
    for (const appId of changes.drop) {
      const accelerator = this.shortcuts.get(appId);
      if (accelerator) globalShortcut.unregister(accelerator);
      this.shortcuts.delete(appId);
    }
    for (const { appId, accelerator } of changes.add) {
      if (this.register(appId, accelerator)) this.shortcuts.set(appId, accelerator);
      else console.error(`The shortcut ${accelerator} of an installed app is taken by another app`);
    }
  }

  private register(appId: string, accelerator: string): boolean {
    try {
      return globalShortcut.register(accelerator, () => this.options.windows()?.open(appId));
    } catch {
      return false;
    }
  }

  private async installed(appId: string): Promise<InstalledApp | undefined> {
    if (!this.apps.has(appId)) await this.sync();
    return this.apps.get(appId);
  }

  private async menuBar(appId: string, title: string | null): Promise<void> {
    if (title === null || this.options.host().menuBar === "unavailable") {
      this.removeTray(appId);
      return;
    }
    this.titles.set(appId, title);
    const existing = this.trays.get(appId);
    if (existing && !existing.isDestroyed()) {
      this.showTitle(appId, existing);
      return;
    }
    const app = await this.installed(appId);
    if (!app) return;
    const image = (await this.options.menuBarImage(app).catch(() => null)) ?? nativeImage.createEmpty();
    if (this.trays.has(appId) || !this.titles.has(appId)) return;
    const tray = new Tray(image);
    this.trays.set(appId, tray);
    this.showTitle(appId, tray);
    await this.refreshTrayMenu(appId);
  }

  private showTitle(appId: string, tray: Tray): void {
    const title = this.titles.get(appId) ?? "";
    const name = this.apps.get(appId)?.name ?? "";
    if (process.platform === "darwin") tray.setTitle(title, { fontType: "monospacedDigit" });
    tray.setToolTip(name && title ? `${name}: ${title}` : name || title);
  }

  private async refreshTrayMenu(appId: string): Promise<void> {
    const tray = this.trays.get(appId);
    const app = this.apps.get(appId);
    if (!tray || tray.isDestroyed() || !app) return;
    const labels = await this.options.labels();
    this.showTitle(appId, tray);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: app.name, enabled: false },
        { type: "separator" },
        { label: labels.open, click: () => this.options.windows()?.open(appId) },
        { label: labels.quit, click: () => this.quit(appId) },
      ]),
    );
  }

  private removeTray(appId: string): void {
    const tray = this.trays.get(appId);
    this.trays.delete(appId);
    this.titles.delete(appId);
    if (tray && !tray.isDestroyed()) tray.destroy();
  }

  private notify(appId: string, title: string, body: string): void {
    if (!Notification.isSupported()) return;
    const name = this.apps.get(appId)?.name;
    const notification = new Notification(
      process.platform === "darwin" && name ? { title: name, subtitle: title, body } : { title, body },
    );
    const forget = () => this.notifications.delete(notification);
    notification.on("click", () => {
      forget();
      this.options.windows()?.open(appId);
    });
    notification.on("close", forget);
    this.notifications.add(notification);
    notification.show();
  }
}
