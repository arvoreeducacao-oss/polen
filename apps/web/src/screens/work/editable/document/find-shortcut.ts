import type { KeyboardPlatform, ShortcutPress } from "../../../../lib/keyboard.ts";

export function findShortcut(event: ShortcutPress, platform: KeyboardPlatform): "find" | "replace" | null {
  const mac = platform === "mac";
  const held = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!held || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === "f" && !event.shiftKey) return "find";
  return key === "h" && event.shiftKey === mac ? "replace" : null;
}
