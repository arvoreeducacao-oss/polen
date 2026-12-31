import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncShortcuts, type ShortcutApp } from "./app-shortcuts.ts";
import {
  bundleIdentifier,
  macInfoPlist,
  macLauncherScript,
  macShortcutStore,
  macShortcutsFolder,
} from "./mac-shortcuts.ts";

const queue: ShortcutApp = {
  id: "app_fila",
  name: "Fila do plantão",
  icon: { glyph: "list-checks", color: "#2E6B47" },
};
const timer: ShortcutApp = { id: "app_timer", name: "Timer", icon: { glyph: "timer", color: "#B4562B" } };

describe("the shortcut an installed app gets in Applications on the Mac", () => {
  it("lives in its own folder under the person's Applications", () => {
    expect(macShortcutsFolder("/Users/ana")).toMatch(/^\/Users\/ana\/Applications\/.+ Apps$/);
  });

  it("gets a bundle identifier macOS accepts", () => {
    expect(bundleIdentifier("app_fila")).toMatch(/^app\.[a-z]+\.desktop\.app\.app-fila$/);
  });

  it("writes the bundle name decomposed, the way macOS writes accented names on disk", () => {
    const plist = macInfoPlist({ id: "app_fila", name: "Fila do plantão & <cia>" });
    expect(plist).toContain(`<string>${"Fila do plantão &amp; &lt;cia&gt;".normalize("NFD")}</string>`);
    expect(plist).toContain(`<string>${bundleIdentifier("app_fila")}</string>`);
    expect(plist).toContain("<key>LSUIElement</key>\n\t<true/>");
  });

  it("only ever opens the app's own link", () => {
    expect(macLauncherScript("app_fila")).toMatch(/^#!\/bin\/sh\nexec \/usr\/bin\/open "[a-z]+:\/\/apps\/app_fila"\n$/);
    expect(() => macLauncherScript('app"; rm -rf ~; "')).toThrow();
  });
});

describe("keeping the Mac shortcuts in step with the installed apps", () => {
  let home: string;
  let folder: string;
  let icons: string[];
  const sync = (apps: (typeof queue)[]) =>
    syncShortcuts(
      macShortcutStore({
        folder,
        writeIcon: async (icon, file) => {
          icons.push(icon.glyph);
          await writeFile(file, "icns");
        },
      }),
      apps,
      null,
    );

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "shortcuts-"));
    folder = macShortcutsFolder(home);
    icons = [];
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it("creates a runnable bundle for each app and leaves it alone while nothing changes", async () => {
    await sync([queue, timer]);
    expect((await readdir(folder)).sort()).toEqual(["Fila do plantão.app", "Timer.app"]);
    const launcher = join(folder, "Fila do plantão.app", "Contents", "MacOS", "launch");
    expect((await stat(launcher)).mode & 0o111).toBe(0o111);
    expect(await readFile(join(folder, "Fila do plantão.app", "Contents", "Resources", "icon.icns"), "utf8")).toBe(
      "icns",
    );
    await sync([queue, timer]);
    expect(icons).toEqual(["list-checks", "timer"]);
  });

  it("recreates the shortcut when the app is renamed or changes its icon", async () => {
    await sync([queue]);
    await sync([{ ...queue, name: "Plantão" }]);
    expect(await readdir(folder)).toEqual(["Plantão.app"]);
    await sync([{ ...queue, name: "Plantão", icon: { glyph: "bell", color: "#2E6B47" } }]);
    expect(await readdir(folder)).toEqual(["Plantão.app"]);
    expect(icons).toEqual(["list-checks", "list-checks", "bell"]);
  });

  it("removes the shortcut of an uninstalled app and the folder once it is empty", async () => {
    await sync([queue, timer]);
    await sync([timer]);
    expect(await readdir(folder)).toEqual(["Timer.app"]);
    await sync([]);
    await expect(readdir(folder)).rejects.toThrow();
  });

  it("never touches something it did not create", async () => {
    await mkdir(join(folder, "Timer.app"), { recursive: true });
    await writeFile(join(folder, "notes.txt"), "mine");
    await sync([queue, timer]);
    expect((await readdir(folder)).sort()).toEqual(["Fila do plantão.app", "Timer.app", "notes.txt"]);
    expect(await readdir(join(folder, "Timer.app"))).toEqual([]);
    await sync([]);
    expect((await readdir(folder)).sort()).toEqual(["Timer.app", "notes.txt"]);
  });

  it("cleans up a bundle left half built", async () => {
    await mkdir(join(folder, ".polen-building-abc.app", "Contents"), { recursive: true });
    await sync([queue]);
    expect(await readdir(folder)).toEqual(["Fila do plantão.app"]);
  });

  it("skips an app whose id could not be a safe link", async () => {
    await sync([{ ...queue, id: "../../evil" }]);
    await expect(readdir(folder)).rejects.toThrow();
  });
});
