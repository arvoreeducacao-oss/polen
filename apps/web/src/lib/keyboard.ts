export type KeyboardPlatform = "mac" | "other";

export function desktopPlatform(): KeyboardPlatform | null {
  if (typeof document === "undefined") return null;
  const shell = document.documentElement.dataset.shell;
  if (shell === "desktop-mac") return "mac";
  if (shell === "desktop") return "other";
  return null;
}

export type DesktopSystem = "mac" | "windows" | "linux";

export function desktopSystem(): DesktopSystem | null {
  const platform = desktopPlatform();
  if (platform === null) return null;
  if (platform === "mac") return "mac";
  return /windows/i.test(navigator.userAgent) ? "windows" : "linux";
}

export function keyboardPlatform(): KeyboardPlatform {
  const desktop = desktopPlatform();
  if (desktop) return desktop;
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent) ? "mac" : "other";
}

const macKeys: Record<string, string> = { Mod: "⌘", Shift: "⇧" };
const otherKeys: Record<string, string> = { Mod: "Ctrl" };

export function shortcutText(keys: string, platform: KeyboardPlatform = keyboardPlatform()): string {
  const parts = keys.split("+");
  return platform === "mac"
    ? parts.map((part) => macKeys[part] ?? part).join("")
    : parts.map((part) => otherKeys[part] ?? part).join("+");
}

export type ShortcutPress = Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "key">;

export function newChatKeys(desktop: KeyboardPlatform | null = desktopPlatform()): string {
  return desktop ? "Mod+N" : "Mod+Shift+O";
}

export function isNewChatKey(event: ShortcutPress, desktop: boolean = desktopPlatform() !== null): boolean {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return false;
  const key = event.key.toLowerCase();
  if (key === "o") return event.shiftKey;
  return desktop && key === "n" && !event.shiftKey;
}
