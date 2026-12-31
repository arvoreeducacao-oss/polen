import { createHash } from "node:crypto";
import { readdir, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import type { InstalledApp } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { isAppId } from "./app-links.ts";

export const shortcutFormat = 1;
export const buildingPrefix = `.${brand.slug}-building-`;

export type ShortcutApp = Pick<InstalledApp, "id" | "name" | "icon">;
export type ShortcutMarker = { appId: string; fingerprint: string };
export type Launcher = { command: string; args: string[] };

export type ShortcutStore = {
  folder: string;
  ownsFolder: boolean;
  fileName: (app: ShortcutApp, displayName: string) => string;
  read: (path: string, fileName: string) => Promise<ShortcutMarker | null>;
  create: (app: ShortcutApp, marker: ShortcutMarker, path: string) => Promise<void>;
  remove: (path: string) => Promise<void>;
  keepIcons?: (fingerprints: ReadonlySet<string>) => Promise<void>;
};

export function fileSafeName(name: string): string {
  const cleaned = name
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}/:\\<>"|?*]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+/, "")
    .replace(/[.\s]+$/, "");
  return [...cleaned].slice(0, 60).join("").trim() || "App";
}

export function displayNames(apps: readonly ShortcutApp[]): Map<string, string> {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const app of apps) {
    const base = fileSafeName(app.name);
    let candidate = base;
    for (let copy = 2; taken.has(candidate.toLowerCase()); copy += 1) candidate = `${base} ${copy}`;
    taken.add(candidate.toLowerCase());
    names.set(app.id, candidate);
  }
  return names;
}

export function shortcutFingerprint(app: ShortcutApp, launcher: Launcher | null): string {
  const facts = [shortcutFormat, app.id, app.name, app.icon.glyph, app.icon.color, launcher];
  return createHash("sha256").update(JSON.stringify(facts)).digest("hex").slice(0, 16);
}

export function launcherFor(input: {
  execPath: string;
  defaultApp: boolean;
  entry: string | undefined;
  appImage: string | undefined;
}): Launcher {
  if (input.appImage) return { command: input.appImage, args: [] };
  return { command: input.execPath, args: input.defaultApp && input.entry ? [input.entry] : [] };
}

export async function syncShortcuts(
  store: ShortcutStore,
  apps: readonly ShortcutApp[],
  launcher: Launcher | null,
): Promise<void> {
  const wanted = apps.filter((app) => isAppId(app.id));
  const names = displayNames(wanted);
  const targets = new Map(
    wanted.map((app) => [app.id, join(store.folder, store.fileName(app, names.get(app.id) ?? "App"))]),
  );
  const fingerprints = new Map(wanted.map((app) => [app.id, shortcutFingerprint(app, launcher)]));
  const entries = await readdir(store.folder).catch(() => [] as string[]);
  const kept = new Set<string>();
  const others = new Set<string>();
  for (const name of entries) {
    const path = join(store.folder, name);
    if (name.startsWith(buildingPrefix)) {
      await rm(path, { recursive: true, force: true });
      continue;
    }
    const marker = await store.read(path, name).catch(() => null);
    if (!marker) {
      others.add(path);
      continue;
    }
    const current = targets.get(marker.appId) === path && fingerprints.get(marker.appId) === marker.fingerprint;
    if (current && !kept.has(marker.appId)) kept.add(marker.appId);
    else await store.remove(path);
  }
  for (const app of wanted) {
    const path = targets.get(app.id);
    const fingerprint = fingerprints.get(app.id);
    if (kept.has(app.id) || !path || !fingerprint) continue;
    if (others.has(path)) {
      console.error("Left an app shortcut out because something else already has its name");
      continue;
    }
    await store.create(app, { appId: app.id, fingerprint }, path).catch((error: unknown) => {
      console.error(`Could not create an app shortcut: ${error instanceof Error ? error.message : "unknown"}`);
    });
  }
  await store.keepIcons?.(new Set(fingerprints.values())).catch(() => undefined);
  if (store.ownsFolder && wanted.length === 0) await rmdir(store.folder).catch(() => undefined);
}
