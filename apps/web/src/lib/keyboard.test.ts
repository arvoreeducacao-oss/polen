import { afterEach, describe, expect, it, vi } from "vitest";
import { isNewChatKey, keyboardPlatform, newChatKeys, shortcutText, type ShortcutPress } from "./keyboard.ts";

function client(shell: string | undefined, platform: string) {
  vi.stubGlobal("document", { documentElement: { dataset: shell ? { shell } : {} } });
  vi.stubGlobal("navigator", { platform, userAgent: "" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("keyboardPlatform", () => {
  it("follows the desktop shell before the browser", () => {
    client("desktop", "MacIntel");
    expect(keyboardPlatform()).toBe("other");
    client("desktop-mac", "Linux x86_64");
    expect(keyboardPlatform()).toBe("mac");
  });

  it("reads the system from the browser when there is no shell", () => {
    client(undefined, "MacIntel");
    expect(keyboardPlatform()).toBe("mac");
    client(undefined, "iPad");
    expect(keyboardPlatform()).toBe("mac");
    client(undefined, "Linux x86_64");
    expect(keyboardPlatform()).toBe("other");
    client(undefined, "Win32");
    expect(keyboardPlatform()).toBe("other");
  });
});

describe("shortcutText", () => {
  it("uses the Mac symbols with nothing between them", () => {
    expect(shortcutText("Mod+N", "mac")).toBe("⌘N");
    expect(shortcutText("Mod+Shift+]", "mac")).toBe("⌘⇧]");
  });

  it("spells the keys out on other systems", () => {
    expect(shortcutText("Mod+N", "other")).toBe("Ctrl+N");
    expect(shortcutText("Mod+Shift+]", "other")).toBe("Ctrl+Shift+]");
  });
});

function press(key: string, modifiers: Partial<ShortcutPress> = {}): ShortcutPress {
  return { key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...modifiers };
}

describe("new chat shortcut", () => {
  it("is Cmd+Shift+O in the browser, where Cmd+N opens a browser window, and Cmd+N in the desktop app", () => {
    expect(shortcutText(newChatKeys(null), "mac")).toBe("⌘⇧O");
    expect(shortcutText(newChatKeys(null), "other")).toBe("Ctrl+Shift+O");
    expect(shortcutText(newChatKeys("mac"), "mac")).toBe("⌘N");
    expect(shortcutText(newChatKeys("other"), "other")).toBe("Ctrl+N");
  });

  it("answers Cmd+Shift+O everywhere and Cmd+N only in the desktop app", () => {
    expect(isNewChatKey(press("O", { metaKey: true, shiftKey: true }), false)).toBe(true);
    expect(isNewChatKey(press("o", { ctrlKey: true, shiftKey: true }), false)).toBe(true);
    expect(isNewChatKey(press("n", { metaKey: true }), false)).toBe(false);
    expect(isNewChatKey(press("n", { metaKey: true }), true)).toBe(true);
    expect(isNewChatKey(press("O", { metaKey: true, shiftKey: true }), true)).toBe(true);
  });

  it("ignores the keys without the modifier, with Alt, or with a different Shift", () => {
    expect(isNewChatKey(press("o", { metaKey: true }), false)).toBe(false);
    expect(isNewChatKey(press("O", { shiftKey: true }), false)).toBe(false);
    expect(isNewChatKey(press("o", { metaKey: true, shiftKey: true, altKey: true }), false)).toBe(false);
    expect(isNewChatKey(press("N", { metaKey: true, shiftKey: true }), true)).toBe(false);
  });
});
