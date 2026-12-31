import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { AppIcon } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { z } from "zod";
import { appLink, isAppId } from "./app-links.ts";
import { buildingPrefix, type Launcher, type ShortcutStore } from "./app-shortcuts.ts";

const filePrefix = `${brand.slug}-app-`;
const appIdKey = `X-${brand.slug}-App-Id`;
const fingerprintKey = `X-${brand.slug}-Fingerprint`;

const LinuxMarker = z.object({ appId: z.string().refine(isAppId), fingerprint: z.string().regex(/^[0-9a-f]{16}$/) });

function dataHome(home: string, xdgDataHome: string | undefined): string {
  return xdgDataHome && xdgDataHome.startsWith("/") ? xdgDataHome : join(home, ".local", "share");
}

export function linuxApplicationsFolder(home: string, xdgDataHome: string | undefined): string {
  return join(dataHome(home, xdgDataHome), "applications");
}

export function linuxIconFolder(home: string, xdgDataHome: string | undefined): string {
  return join(dataHome(home, xdgDataHome), "icons", `${brand.slug}-apps`);
}

function desktopString(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replace(/\p{Cc}/gu, " ");
}

function execArgument(argument: string): string {
  const quoted = /^[A-Za-z0-9_\-./:+=@,]+$/.test(argument)
    ? argument
    : `"${argument.replace(/[\\"`$]/g, (character) => `\\${character}`)}"`;
  return quoted.replace(/\\/g, "\\\\").replace(/%/g, "%%");
}

export function linuxDesktopEntry(input: {
  appId: string;
  name: string;
  fingerprint: string;
  launcher: Launcher;
  icon: string;
}): string {
  const exec = [input.launcher.command, ...input.launcher.args, appLink(input.appId)].map(execArgument).join(" ");
  return [
    "[Desktop Entry]",
    "Type=Application",
    "Version=1.0",
    `Name=${desktopString(input.name)}`,
    `Exec=${exec}`,
    `Icon=${desktopString(input.icon)}`,
    "Terminal=false",
    "Categories=Utility;",
    `${appIdKey}=${input.appId}`,
    `${fingerprintKey}=${input.fingerprint}`,
    "",
  ].join("\n");
}

export function desktopEntryMarker(text: string): z.infer<typeof LinuxMarker> | null {
  const values = new Map<string, string>();
  let inEntry = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("[")) inEntry = line.trim() === "[Desktop Entry]";
    else if (inEntry) {
      const equals = line.indexOf("=");
      if (equals > 0) values.set(line.slice(0, equals).trim(), line.slice(equals + 1).trim());
    }
  }
  const parsed = LinuxMarker.safeParse({ appId: values.get(appIdKey), fingerprint: values.get(fingerprintKey) });
  return parsed.success ? parsed.data : null;
}

export function linuxShortcutStore(options: {
  folder: string;
  iconFolder: string;
  launcher: Launcher;
  writeIcon: (icon: AppIcon, file: string) => Promise<void>;
}): ShortcutStore {
  return {
    folder: options.folder,
    ownsFolder: false,
    fileName: (app) => `${filePrefix}${app.id}.desktop`,
    read: async (path, fileName) => {
      if (!fileName.startsWith(filePrefix) || !fileName.endsWith(".desktop")) return null;
      return desktopEntryMarker(await readFile(path, "utf8"));
    },
    create: async (app, marker, path) => {
      await mkdir(options.folder, { recursive: true });
      await mkdir(options.iconFolder, { recursive: true });
      const icon = join(options.iconFolder, `${marker.fingerprint}.png`);
      await options.writeIcon(app.icon, icon);
      const building = join(options.folder, `${buildingPrefix}${randomBytes(6).toString("hex")}`);
      try {
        const entry = linuxDesktopEntry({
          appId: app.id,
          name: app.name,
          fingerprint: marker.fingerprint,
          launcher: options.launcher,
          icon,
        });
        await writeFile(building, entry, { mode: 0o644 });
        await rename(building, path);
      } finally {
        await rm(building, { force: true });
      }
    },
    remove: (path) => rm(path, { force: true }),
    keepIcons: async (fingerprints) => {
      const files = await readdir(options.iconFolder).catch(() => [] as string[]);
      for (const file of files) {
        if (file.endsWith(".png") && !fingerprints.has(basename(file, ".png"))) {
          await rm(join(options.iconFolder, file), { force: true });
        }
      }
    },
  };
}
