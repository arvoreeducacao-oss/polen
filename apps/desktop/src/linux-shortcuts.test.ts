import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncShortcuts, type ShortcutApp } from "./app-shortcuts.ts";
import {
  desktopEntryMarker,
  linuxApplicationsFolder,
  linuxDesktopEntry,
  linuxIconFolder,
  linuxShortcutStore,
} from "./linux-shortcuts.ts";

const queue: ShortcutApp = {
  id: "app_fila",
  name: "Fila do plantão",
  icon: { glyph: "list-checks", color: "#2E6B47" },
};
const appImage = { command: "/home/ana/Apps/My App.AppImage", args: [] };

describe("the shortcut an installed app gets in the Linux applications menu", () => {
  it("follows XDG_DATA_HOME when it is set", () => {
    expect(linuxApplicationsFolder("/home/ana", undefined)).toBe("/home/ana/.local/share/applications");
    expect(linuxApplicationsFolder("/home/ana", "/data/ana")).toBe("/data/ana/applications");
    expect(linuxApplicationsFolder("/home/ana", "relative")).toBe("/home/ana/.local/share/applications");
    expect(linuxIconFolder("/home/ana", undefined)).toMatch(/^\/home\/ana\/\.local\/share\/icons\/[a-z]+-apps$/);
  });

  it("starts the program itself with the app's link, quoted the way desktop files want", () => {
    const entry = linuxDesktopEntry({
      appId: "app_fila",
      name: "Fila do plantão",
      fingerprint: "0123456789abcdef",
      launcher: { command: "/opt/Weird $dir/100%/app", args: [] },
      icon: "/home/ana/.local/share/icons/apps/0123456789abcdef.png",
    });
    expect(entry).toContain('Exec="/opt/Weird \\\\$dir/100%%/app" ');
    expect(entry).toMatch(/Exec=.* [a-z]+:\/\/apps\/app_fila\n/);
    expect(entry).toContain("Name=Fila do plantão\n");
    expect(entry).toContain("Icon=/home/ana/.local/share/icons/apps/0123456789abcdef.png\n");
    expect(entry).not.toContain("StartupWMClass");
  });

  it("keeps a name on one line", () => {
    const entry = linuxDesktopEntry({
      appId: "app_fila",
      name: "Fila\nExec=rm -rf ~",
      fingerprint: "0123456789abcdef",
      launcher: appImage,
      icon: "/icon.png",
    });
    expect(entry).toContain("Name=Fila\\nExec=rm -rf ~\n");
    expect(entry.match(/^Exec=/gm)).toHaveLength(1);
  });

  it("reads back which app a desktop file opens, and only from its own section", () => {
    const entry = linuxDesktopEntry({
      appId: "app_fila",
      name: "Fila",
      fingerprint: "0123456789abcdef",
      launcher: appImage,
      icon: "/icon.png",
    });
    expect(desktopEntryMarker(entry)).toEqual({ appId: "app_fila", fingerprint: "0123456789abcdef" });
    const moved = entry.replace("[Desktop Entry]", "[Desktop Action other]");
    expect(desktopEntryMarker(moved)).toBeNull();
    expect(desktopEntryMarker("[Desktop Entry]\nName=Other\n")).toBeNull();
  });
});

describe("keeping the Linux shortcuts in step with the installed apps", () => {
  let home: string;
  let folder: string;
  let iconFolder: string;
  const sync = (apps: (typeof queue)[], launcher = appImage) =>
    syncShortcuts(
      linuxShortcutStore({ folder, iconFolder, launcher, writeIcon: (_icon, file) => writeFile(file, "png") }),
      apps,
      launcher,
    );

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "applications-"));
    folder = linuxApplicationsFolder(home, undefined);
    iconFolder = linuxIconFolder(home, undefined);
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it("writes one desktop file per app next to the person's other applications", async () => {
    await sync([queue]);
    const [file] = await readdir(folder);
    expect(file).toMatch(/^[a-z]+-app-app_fila\.desktop$/);
    const entry = await readFile(join(folder, file ?? ""), "utf8");
    expect(entry).toContain('Exec="/home/ana/Apps/My App.AppImage" ');
    expect(await readdir(iconFolder)).toHaveLength(1);
  });

  it("rewrites the file when the AppImage moves and removes it on uninstall, leaving the folder", async () => {
    await sync([queue]);
    await sync([queue], { command: "/home/ana/App.AppImage", args: [] });
    const [file] = await readdir(folder);
    expect(await readFile(join(folder, file ?? ""), "utf8")).toContain("Exec=/home/ana/App.AppImage ");
    expect(await readdir(iconFolder)).toHaveLength(1);
    await sync([]);
    expect(await readdir(folder)).toEqual([]);
    expect(await readdir(iconFolder)).toEqual([]);
  });

  it("never touches the person's other desktop files", async () => {
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "editor.desktop"), "[Desktop Entry]\nName=Editor\n");
    await sync([queue]);
    await sync([]);
    expect(await readdir(folder)).toEqual(["editor.desktop"]);
  });
});
