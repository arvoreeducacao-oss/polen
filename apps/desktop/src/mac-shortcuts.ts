import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AppIcon } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { z } from "zod";
import { appLink, isAppId } from "./app-links.ts";
import { buildingPrefix, shortcutFormat, type ShortcutApp, type ShortcutStore } from "./app-shortcuts.ts";

const markerFile = `${brand.slug}-app.json`;
const launcherName = "launch";
const iconName = "icon";

const MacMarker = z.object({ appId: z.string(), fingerprint: z.string() });

export function macShortcutsFolder(home: string): string {
  return join(home, "Applications", `${brand.name} Apps`);
}

export function bundleIdentifier(appId: string): string {
  return `app.${brand.slug}.desktop.app.${appId.replace(/[^A-Za-z0-9-]/g, "-")}`;
}

function xmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function macInfoPlist(app: Pick<ShortcutApp, "id" | "name">): string {
  const entries: [string, string | boolean][] = [
    ["CFBundleIdentifier", bundleIdentifier(app.id)],
    ["CFBundleName", app.name.normalize("NFD")],
    ["CFBundleDisplayName", app.name],
    ["CFBundleExecutable", launcherName],
    ["CFBundleIconFile", iconName],
    ["CFBundlePackageType", "APPL"],
    ["CFBundleInfoDictionaryVersion", "6.0"],
    ["CFBundleShortVersionString", "1.0"],
    ["CFBundleVersion", String(shortcutFormat)],
    ["LSUIElement", true],
  ];
  const body = entries
    .map(([key, value]) =>
      typeof value === "boolean"
        ? `\t<key>${key}</key>\n\t<${value}/>`
        : `\t<key>${key}</key>\n\t<string>${xmlText(value)}</string>`,
    )
    .join("\n");
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<plist version="1.0">`,
    `<dict>`,
    body,
    `</dict>`,
    `</plist>`,
    ``,
  ].join("\n");
}

export function macLauncherScript(appId: string): string {
  if (!isAppId(appId)) throw new Error("invalid_app_id");
  return `#!/bin/sh\nexec /usr/bin/open "${appLink(appId)}"\n`;
}

export function macShortcutStore(options: {
  folder: string;
  writeIcon: (icon: AppIcon, file: string) => Promise<void>;
}): ShortcutStore {
  return {
    folder: options.folder,
    ownsFolder: true,
    fileName: (_app, displayName) => `${displayName}.app`,
    read: async (path, fileName) => {
      if (!fileName.endsWith(".app")) return null;
      const text = await readFile(join(path, "Contents", "Resources", markerFile), "utf8");
      const parsed = MacMarker.safeParse(JSON.parse(text));
      return parsed.success ? parsed.data : null;
    },
    create: async (app, marker, path) => {
      await mkdir(options.folder, { recursive: true });
      const building = join(options.folder, `${buildingPrefix}${randomBytes(6).toString("hex")}.app`);
      try {
        const contents = join(building, "Contents");
        const resources = join(contents, "Resources");
        await mkdir(join(contents, "MacOS"), { recursive: true });
        await mkdir(resources, { recursive: true });
        await writeFile(join(contents, "Info.plist"), macInfoPlist(app));
        await writeFile(join(contents, "PkgInfo"), "APPL????");
        const launcher = join(contents, "MacOS", launcherName);
        await writeFile(launcher, macLauncherScript(app.id));
        await chmod(launcher, 0o755);
        await options.writeIcon(app.icon, join(resources, `${iconName}.icns`));
        await writeFile(join(resources, markerFile), JSON.stringify(marker));
        await rename(building, path);
      } finally {
        await rm(building, { recursive: true, force: true });
      }
    },
    remove: (path) => rm(path, { recursive: true, force: true }),
  };
}
