import { execFile } from "node:child_process";
import type { AppHostAbility, AppHostSupport } from "@polen/shared";
import { z } from "zod";

const statusNotifierWatcher = "org.kde.StatusNotifierWatcher";
const OwnerAnswer = z.enum(["true", "false"]);

export function hostSupport(input: {
  platform: NodeJS.Platform;
  sessionType: string | undefined;
  statusNotifierHost: boolean | null;
}): AppHostSupport {
  if (input.platform !== "linux") {
    return { menuBar: "available", globalShortcut: "available", alwaysOnTop: "available" };
  }
  const wayland = input.sessionType?.toLowerCase() === "wayland";
  const menuBar: AppHostAbility =
    input.statusNotifierHost === true
      ? "available"
      : input.statusNotifierHost === false && wayland
        ? "unavailable"
        : "unknown";
  const windowing: AppHostAbility = wayland ? "unknown" : "available";
  return { menuBar, globalShortcut: windowing, alwaysOnTop: windowing };
}

export function ownerAnswer(output: string): boolean | null {
  const match = /\b(true|false)\b/.exec(output);
  const parsed = OwnerAnswer.safeParse(match?.[1]);
  return parsed.success ? parsed.data === "true" : null;
}

function ask(command: string, args: string[]): Promise<boolean | null> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 3000 }, (error, stdout) => resolve(error ? null : ownerAnswer(stdout)));
  });
}

export async function statusNotifierHostPresent(): Promise<boolean | null> {
  const fromGdbus = await ask("gdbus", [
    "call",
    "--session",
    "--dest",
    "org.freedesktop.DBus",
    "--object-path",
    "/org/freedesktop/DBus",
    "--method",
    "org.freedesktop.DBus.NameHasOwner",
    statusNotifierWatcher,
  ]);
  if (fromGdbus !== null) return fromGdbus;
  return ask("dbus-send", [
    "--session",
    "--print-reply",
    "--dest=org.freedesktop.DBus",
    "/org/freedesktop/DBus",
    "org.freedesktop.DBus.NameHasOwner",
    `string:${statusNotifierWatcher}`,
  ]);
}

export async function detectHostSupport(): Promise<AppHostSupport> {
  const statusNotifierHost = process.platform === "linux" ? await statusNotifierHostPresent() : null;
  return hostSupport({ platform: process.platform, sessionType: process.env.XDG_SESSION_TYPE, statusNotifierHost });
}
