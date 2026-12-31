import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { previousUserDataName, settleUserDataFolder } from "./user-data.ts";

const roots: string[] = [];
const permissionsApply = process.platform !== "win32" && process.getuid?.() !== 0;

function appData(): string {
  const root = mkdtempSync(join(tmpdir(), "user-data-"));
  roots.push(root);
  return root;
}

function folderWithFile(path: string, name: string, text: string): void {
  mkdirSync(join(path, "Local Storage"), { recursive: true });
  writeFileSync(join(path, "Local Storage", name), text);
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    chmodSync(root, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
});

describe("the app data folder after the rename", () => {
  it("moves the folder the old app name used, with everything in it, on the first launch", () => {
    const root = appData();
    folderWithFile(join(root, previousUserDataName), "leveldb.log", "theme=dark");

    const settled = settleUserDataFolder(root, "polen");

    expect(settled).toEqual({ folder: join(root, "polen"), movedFrom: join(root, previousUserDataName) });
    expect(readFileSync(join(root, "polen", "Local Storage", "leveldb.log"), "utf8")).toBe("theme=dark");
    expect(existsSync(join(root, previousUserDataName))).toBe(false);
  });

  it("keeps the new folder on later launches and leaves an old one alone", () => {
    const root = appData();
    folderWithFile(join(root, "polen"), "leveldb.log", "current");
    folderWithFile(join(root, previousUserDataName), "leveldb.log", "older");

    const settled = settleUserDataFolder(root, "polen");

    expect(settled).toEqual({ folder: join(root, "polen"), movedFrom: null });
    expect(readFileSync(join(root, "polen", "Local Storage", "leveldb.log"), "utf8")).toBe("current");
    expect(readFileSync(join(root, previousUserDataName, "Local Storage", "leveldb.log"), "utf8")).toBe("older");
  });

  it("starts in the new folder on a computer that never ran the old app", () => {
    const root = appData();

    expect(settleUserDataFolder(root, "polen")).toEqual({ folder: join(root, "polen"), movedFrom: null });
    expect(existsSync(join(root, "polen"))).toBe(false);
  });

  it.runIf(permissionsApply)("keeps using the old folder when it cannot be moved, so nothing is lost", () => {
    const root = appData();
    folderWithFile(join(root, previousUserDataName), "leveldb.log", "theme=dark");
    chmodSync(root, 0o500);

    const settled = settleUserDataFolder(root, "polen");

    expect(settled).toEqual({ folder: join(root, previousUserDataName), movedFrom: null });
    expect(readFileSync(join(root, previousUserDataName, "Local Storage", "leveldb.log"), "utf8")).toBe("theme=dark");
  });
});
