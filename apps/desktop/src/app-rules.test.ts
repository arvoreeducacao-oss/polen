import type { InstalledApp } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { menuBarLabels, shortcutChanges, uninstalledApps } from "./app-rules.ts";

function installed(id: string, shortcut: string | null = null): InstalledApp {
  return {
    id,
    artifactId: `art_${id}`,
    name: `App ${id}`,
    icon: { glyph: "list-checks", color: "#2E6B47" },
    version: 1,
    grants: [],
    asks: [],
    pending: [],
    connectors: [],
    shortcut,
    createdAt: "2026-11-29T12:00:00.000Z",
    updatedAt: "2026-11-29T12:00:00.000Z",
  };
}

describe("what the desktop keeps in step with the installed apps", () => {
  it("registers exactly the shortcuts the list has, swapping a changed one and dropping the rest", () => {
    const registered = new Map([
      ["kept", "Alt+Shift+K"],
      ["changed", "Alt+Shift+C"],
      ["cleared", "Alt+Shift+R"],
      ["removed", "Alt+Shift+X"],
    ]);
    const apps = [
      installed("kept", "Alt+Shift+K"),
      installed("changed", "Alt+Shift+D"),
      installed("cleared"),
      installed("fresh", "Alt+Shift+F"),
    ];
    const changes = shortcutChanges(registered, apps);
    expect(changes.drop.sort()).toEqual(["changed", "cleared", "removed"]);
    expect(changes.add).toEqual([
      { appId: "changed", accelerator: "Alt+Shift+D" },
      { appId: "fresh", accelerator: "Alt+Shift+F" },
    ]);
  });

  it("finds the windows and tray items of apps that were uninstalled", () => {
    expect(uninstalledApps([installed("open")], ["open", "gone", "gone", "tray-only"])).toEqual(["gone", "tray-only"]);
  });

  it("names the tray actions in the person's language", () => {
    expect(menuBarLabels(["pt-BR"])).toEqual({ open: "Abrir", quit: "Fechar o app" });
    expect(menuBarLabels(["en-US"])).toEqual({ open: "Open", quit: "Close the app" });
  });
});
