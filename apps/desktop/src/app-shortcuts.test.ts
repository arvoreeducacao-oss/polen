import { describe, expect, it } from "vitest";
import { displayNames, fileSafeName, launcherFor, shortcutFingerprint, type ShortcutApp } from "./app-shortcuts.ts";

const queue: ShortcutApp = {
  id: "app_fila",
  name: "Fila do plantão",
  icon: { glyph: "list-checks", color: "#2E6B47" },
};

describe("what every app shortcut has in common", () => {
  it("turns any app name into a file name every system can show", () => {
    expect(fileSafeName("Fila do plantão")).toBe("Fila do plantão");
    expect(fileSafeName("Fila do plantão".normalize("NFD"))).toBe("Fila do plantão");
    expect(fileSafeName('Vendas/Compras: "Q4" <final>?')).toBe("Vendas Compras Q4 final");
    expect(fileSafeName("..hidden")).toBe("hidden");
    expect(fileSafeName("trailing. ")).toBe("trailing");
    expect(fileSafeName("line\nbreak‮trick")).toBe("line break trick");
    expect(fileSafeName("   ")).toBe("App");
  });

  it("keeps two apps with the same name apart", () => {
    const names = displayNames([queue, { ...queue, id: "app_other", name: "fila do plantão" }]);
    expect([...names.values()]).toEqual(["Fila do plantão", "fila do plantão 2"]);
  });

  it("changes the fingerprint when anything the shortcut shows or runs changes", () => {
    const launcher = { command: "/opt/app/app", args: [] };
    const base = shortcutFingerprint(queue, launcher);
    expect(shortcutFingerprint(queue, launcher)).toBe(base);
    expect(shortcutFingerprint({ ...queue, name: "Plantão" }, launcher)).not.toBe(base);
    expect(shortcutFingerprint({ ...queue, icon: { ...queue.icon, glyph: "bell" } }, launcher)).not.toBe(base);
    expect(shortcutFingerprint({ ...queue, icon: { ...queue.icon, color: "#000000" } }, launcher)).not.toBe(base);
    expect(shortcutFingerprint(queue, { command: "/home/ana/App.AppImage", args: [] })).not.toBe(base);
  });

  it("starts the program the person launched, and the AppImage file rather than its mounted copy", () => {
    expect(launcherFor({ execPath: "/opt/app/app", defaultApp: false, entry: "--flag", appImage: undefined })).toEqual({
      command: "/opt/app/app",
      args: [],
    });
    expect(
      launcherFor({
        execPath: "/tmp/.mount_x/app",
        defaultApp: false,
        entry: undefined,
        appImage: "/home/ana/App.AppImage",
      }),
    ).toEqual({ command: "/home/ana/App.AppImage", args: [] });
    expect(
      launcherFor({ execPath: "/dev/electron", defaultApp: true, entry: "/dev/stage", appImage: undefined }),
    ).toEqual({
      command: "/dev/electron",
      args: ["/dev/stage"],
    });
  });
});
