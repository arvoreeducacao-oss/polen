import { z } from "zod";

export const defaultQuickAskShortcut = "Alt+Space";
export const quickAskFloatingParam = "floating";

const modifierOrder = ["Command", "Control", "Alt", "Shift", "Super"] as const;
const keyPattern =
  /^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Tab|Enter|Backspace|Delete|Insert|Up|Down|Left|Right|Home|End|PageUp|PageDown|Plus|[`\-=[\];',./\\])$/;

export function isAccelerator(value: string): boolean {
  if (value === "") return true;
  const parts = value.split("+");
  const key = parts.pop() ?? "";
  const known = new Set<string>(modifierOrder);
  return (
    parts.length > 0 &&
    parts.every((modifier) => known.has(modifier)) &&
    new Set(parts).size === parts.length &&
    keyPattern.test(key)
  );
}

export const QuickAskShortcut = z.string().max(60).refine(isAccelerator, { message: "invalid_shortcut" });

const namedCodes: Record<string, string> = {
  Space: "Space",
  Tab: "Tab",
  Enter: "Enter",
  NumpadEnter: "Enter",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Backquote: "`",
};

export type ShortcutKeys = {
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

function keyFromCode(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1] ?? null;
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(code);
  if (digit) return digit[1] ?? null;
  if (/^F(?:[1-9]|1\d|2[0-4])$/.test(code)) return code;
  return namedCodes[code] ?? null;
}

export type ShortcutRecording = { accelerator: string | null; held: string; needsModifier: boolean };

export function readShortcutKeys(keys: ShortcutKeys, platform: "mac" | "other"): ShortcutRecording {
  const modifiers = modifierOrder.filter(
    (modifier) =>
      (modifier === "Command" && platform === "mac" && keys.metaKey) ||
      (modifier === "Super" && platform === "other" && keys.metaKey) ||
      (modifier === "Control" && keys.ctrlKey) ||
      (modifier === "Alt" && keys.altKey) ||
      (modifier === "Shift" && keys.shiftKey),
  );
  const held = modifiers.length > 0 ? shortcutLabel(modifiers.join("+"), platform) : "";
  const key = keyFromCode(keys.code);
  if (!key) return { accelerator: null, held, needsModifier: false };
  if (modifiers.length === 0) return { accelerator: null, held, needsModifier: true };
  const accelerator = [...modifiers, key].join("+");
  return { accelerator: isAccelerator(accelerator) ? accelerator : null, held, needsModifier: false };
}

export function acceleratorFromKeys(keys: ShortcutKeys, platform: "mac" | "other"): string | null {
  return readShortcutKeys(keys, platform).accelerator;
}

export function shortcutLabel(accelerator: string, platform: "mac" | "other"): string {
  const names: Record<string, string> =
    platform === "mac"
      ? { Command: "⌘", Control: "⌃", Alt: "⌥", Shift: "⇧", Space: "Space" }
      : { Super: "Win", Control: "Ctrl" };
  return accelerator
    .split("+")
    .map((part) => names[part] ?? part)
    .join(platform === "mac" ? " " : "+");
}
