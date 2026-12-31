import { describe, expect, it } from "vitest";
import { QuickAskShortcut, acceleratorFromKeys, isAccelerator, readShortcutKeys, shortcutLabel } from "./quick-ask.ts";

const keys = (
  code: string,
  modifiers: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {},
) => ({
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});

describe("quick ask shortcut", () => {
  it("accepts accelerators with a modifier, and empty for off", () => {
    for (const value of ["Alt+Space", "Command+Shift+K", "Control+Alt+F12", "Super+Space", ""]) {
      expect(isAccelerator(value), value).toBe(true);
    }
    for (const value of ["Space", "Alt", "Alt+Alt+Space", "Hyper+Space", "Alt+Spacebar", "Alt+Space;rm"]) {
      expect(isAccelerator(value), value).toBe(false);
    }
    expect(QuickAskShortcut.safeParse("Alt+Space").success).toBe(true);
    expect(QuickAskShortcut.safeParse("Space").success).toBe(false);
  });

  it("turns pressed keys into an accelerator, by physical key and in a stable order", () => {
    expect(acceleratorFromKeys(keys("Space", { altKey: true }), "mac")).toBe("Alt+Space");
    expect(acceleratorFromKeys(keys("KeyK", { shiftKey: true, metaKey: true }), "mac")).toBe("Command+Shift+K");
    expect(acceleratorFromKeys(keys("KeyK", { metaKey: true }), "other")).toBe("Super+K");
    expect(acceleratorFromKeys(keys("Digit1", { ctrlKey: true, altKey: true }), "other")).toBe("Control+Alt+1");
    expect(acceleratorFromKeys(keys("Space"), "other")).toBeNull();
    expect(acceleratorFromKeys(keys("AltLeft", { altKey: true }), "mac")).toBeNull();
  });

  it("shows the shortcut the way each system writes it", () => {
    expect(shortcutLabel("Alt+Space", "mac")).toBe("⌥ Space");
    expect(shortcutLabel("Alt+Space", "other")).toBe("Alt+Space");
    expect(shortcutLabel("Control+Super+K", "other")).toBe("Ctrl+Win+K");
  });

  it("tells the settings field which modifiers are held and when a key came without one", () => {
    expect(readShortcutKeys(keys("AltLeft", { altKey: true, shiftKey: true }), "mac")).toEqual({
      accelerator: null,
      held: "⌥ ⇧",
      needsModifier: false,
    });
    expect(readShortcutKeys(keys("KeyK"), "mac")).toEqual({ accelerator: null, held: "", needsModifier: true });
    expect(readShortcutKeys(keys("CapsLock"), "other")).toEqual({ accelerator: null, held: "", needsModifier: false });
    expect(readShortcutKeys(keys("KeyK", { ctrlKey: true, metaKey: true }), "other")).toEqual({
      accelerator: "Control+Super+K",
      held: "Ctrl+Win",
      needsModifier: false,
    });
  });
});
