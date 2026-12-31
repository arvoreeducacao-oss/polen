import { mkdir, readdir, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { AppIcon } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { ShortcutDetails } from "electron";
import { appIdFromLink, appLink } from "./app-links.ts";
import type { Launcher, ShortcutStore } from "./app-shortcuts.ts";

export type ShortcutLinks = {
  write: (path: string, details: ShortcutDetails) => boolean;
  read: (path: string) => ShortcutDetails;
};

export function windowsShortcutsFolder(appData: string): string {
  return join(appData, "Microsoft", "Windows", "Start Menu", "Programs", `${brand.name} Apps`);
}

function quotedArgument(argument: string): string {
  if (argument && !/[\s"]/.test(argument)) return argument;
  let quoted = '"';
  let backslashes = 0;
  for (const character of argument) {
    if (character === "\\") {
      backslashes += 1;
      continue;
    }
    quoted += "\\".repeat(character === '"' ? backslashes * 2 + 1 : backslashes) + character;
    backslashes = 0;
  }
  return `${quoted}${"\\".repeat(backslashes * 2)}"`;
}

export function windowsArguments(args: readonly string[]): string {
  return args.map(quotedArgument).join(" ");
}

function samePath(left: string, right: string): boolean {
  return resolve(left).toLowerCase() === resolve(right).toLowerCase();
}

export function windowsShortcutStore(options: {
  folder: string;
  iconFolder: string;
  launcher: Launcher;
  writeIcon: (icon: AppIcon, file: string) => Promise<void>;
  links: ShortcutLinks;
}): ShortcutStore {
  return {
    folder: options.folder,
    ownsFolder: true,
    fileName: (_app, displayName) => `${displayName}.lnk`,
    read: async (path, fileName) => {
      if (!fileName.toLowerCase().endsWith(".lnk")) return null;
      const details = options.links.read(path);
      const appId = appIdFromLink(details.args?.trim().split(/\s+/).pop() ?? "");
      if (!appId) return null;
      const icon = details.icon ?? "";
      const fingerprint = icon && samePath(dirname(icon), options.iconFolder) ? basename(icon, ".ico") : "";
      return { appId, fingerprint };
    },
    create: async (app, marker, path) => {
      await mkdir(options.folder, { recursive: true });
      await mkdir(options.iconFolder, { recursive: true });
      const icon = join(options.iconFolder, `${marker.fingerprint}.ico`);
      await options.writeIcon(app.icon, icon);
      const written = options.links.write(path, {
        target: options.launcher.command,
        args: windowsArguments([...options.launcher.args, appLink(app.id)]),
        icon,
        iconIndex: 0,
        description: app.name,
      });
      if (!written) throw new Error("shortcut_not_written");
    },
    remove: (path) => rm(path, { force: true }),
    keepIcons: async (fingerprints) => {
      const files = await readdir(options.iconFolder).catch(() => [] as string[]);
      for (const file of files) {
        if (file.endsWith(".ico") && !fingerprints.has(basename(file, ".ico"))) {
          await rm(join(options.iconFolder, file), { force: true });
        }
      }
    },
  };
}
