import { writeFileSync } from "node:fs";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ShortcutDetails } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncShortcuts, type ShortcutApp } from "./app-shortcuts.ts";
import { windowsArguments, windowsShortcutStore, windowsShortcutsFolder } from "./windows-shortcuts.ts";

const queue: ShortcutApp = {
  id: "app_fila",
  name: "Fila do plantão",
  icon: { glyph: "list-checks", color: "#2E6B47" },
};
const launcher = { command: "C:\\Program Files\\App\\App.exe", args: [] };

describe("the shortcut an installed app gets in the Windows Start menu", () => {
  it("lives in its own folder of the Start menu", () => {
    expect(windowsShortcutsFolder("/appdata")).toMatch(/\/Microsoft\/Windows\/Start Menu\/Programs\/.+ Apps$/);
  });

  it("quotes arguments the way Windows splits them", () => {
    expect(windowsArguments(["polen://apps/app_fila"])).toBe("polen://apps/app_fila");
    expect(windowsArguments(["C:\\dev\\my stage\\", "x"])).toBe('"C:\\dev\\my stage\\\\" x');
    expect(windowsArguments(['say "hi"'])).toBe('"say \\"hi\\""');
    expect(windowsArguments([""])).toBe('""');
  });
});

describe("keeping the Windows shortcuts in step with the installed apps", () => {
  let root: string;
  let folder: string;
  let iconFolder: string;
  let links: Map<string, ShortcutDetails>;
  const sync = (apps: (typeof queue)[], current = launcher) =>
    syncShortcuts(
      windowsShortcutStore({
        folder,
        iconFolder,
        launcher: current,
        writeIcon: (_icon, file) => writeFile(file, "ico"),
        links: {
          write: (path, details) => {
            links.set(path, details);
            writeFileSync(path, "lnk");
            return true;
          },
          read: (path) => {
            const details = links.get(path);
            if (!details) throw new Error("not a shortcut");
            return details;
          },
        },
      }),
      apps,
      current,
    );

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "start-menu-"));
    folder = windowsShortcutsFolder(root);
    iconFolder = join(root, "app-icons");
    links = new Map();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("points the shortcut at the program with the app's link and an icon of its own", async () => {
    await sync([queue]);
    const details = links.get(join(folder, "Fila do plantão.lnk"));
    expect(details?.target).toBe(launcher.command);
    expect(details?.args).toMatch(/^[a-z]+:\/\/apps\/app_fila$/);
    expect(details?.icon).toMatch(/app-icons[\\/][0-9a-f]{16}\.ico$/);
    expect(await readdir(iconFolder)).toHaveLength(1);
  });

  it("rewrites the shortcut when the program moves, and drops the old icon", async () => {
    await sync([queue]);
    const before = links.get(join(folder, "Fila do plantão.lnk"))?.icon;
    await sync([queue], { command: "D:\\App\\App.exe", args: [] });
    const after = links.get(join(folder, "Fila do plantão.lnk"));
    expect(after?.target).toBe("D:\\App\\App.exe");
    expect(after?.icon).not.toBe(before);
    expect(await readdir(iconFolder)).toHaveLength(1);
  });

  it("removes the shortcut, its icon and the folder when the app is uninstalled", async () => {
    await sync([queue]);
    await sync([]);
    await expect(readdir(folder)).rejects.toThrow();
    expect(await readdir(iconFolder)).toEqual([]);
  });

  it("never touches a shortcut that does not open one of its apps", async () => {
    await sync([queue]);
    const foreign = join(folder, "Other.lnk");
    links.set(foreign, { target: "C:\\Other.exe", args: "--start" });
    await writeFile(foreign, "lnk");
    await sync([]);
    expect(await readdir(folder)).toEqual(["Other.lnk"]);
  });
});
