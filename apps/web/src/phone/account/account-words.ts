import { isDriveApp, type DriveShortcut } from "@polen/shared";

export type NameAndMore = { name: string; more: number } | null;

export function nameAndMore(names: readonly string[]): NameAndMore {
  const [name] = names;
  return name === undefined ? null : { name, more: names.length - 1 };
}

export function appNames(shortcuts: readonly (readonly DriveShortcut[])[]): string[] {
  const seen = new Map<string, string>();
  for (const shortcut of shortcuts.flat())
    if (isDriveApp(shortcut) && !seen.has(shortcut.itemId)) seen.set(shortcut.itemId, shortcut.title);
  return [...seen.values()];
}
