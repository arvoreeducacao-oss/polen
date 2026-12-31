import type { InstalledApp } from "@polen/shared";
import { resolveLocale, translate } from "@polen/shared/i18n";

export type MenuBarLabels = { open: string; quit: string };

export type ShortcutChanges = {
  drop: string[];
  add: { appId: string; accelerator: string }[];
};

export function shortcutChanges(
  registered: ReadonlyMap<string, string>,
  apps: readonly InstalledApp[],
): ShortcutChanges {
  const wanted = new Map<string, string>();
  for (const app of apps) {
    if (app.shortcut) wanted.set(app.id, app.shortcut);
  }
  const drop = [...registered].filter(([appId, accelerator]) => wanted.get(appId) !== accelerator).map(([id]) => id);
  const add = [...wanted]
    .filter(([appId, accelerator]) => registered.get(appId) !== accelerator)
    .map(([appId, accelerator]) => ({ appId, accelerator }));
  return { drop, add };
}

export function uninstalledApps(apps: readonly InstalledApp[], shown: readonly string[]): string[] {
  const installed = new Set(apps.map((app) => app.id));
  return [...new Set(shown)].filter((appId) => !installed.has(appId));
}

export function menuBarLabels(preferred: readonly string[]): MenuBarLabels {
  const locale = resolveLocale(preferred);
  return { open: translate(locale, "executor.window.appOpen"), quit: translate(locale, "executor.window.appQuit") };
}
