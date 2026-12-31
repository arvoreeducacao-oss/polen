import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  findSkills,
  isScript,
  maxArchiveBytes,
  maxSkillFileBytes,
  readSkillArchive,
  safeRelativePath,
  type SkillFiles,
} from "./skill-package.ts";

const skillMarkdown = `---
name: northwind-brand
description: "Use for every Northwind slide and document."
---

# Northwind brand
`;

describe("safeRelativePath", () => {
  it("keeps paths inside the package and normalizes them", () => {
    expect(safeRelativePath("logos/logo.png")).toBe("logos/logo.png");
    expect(safeRelativePath("./logos//logo.png")).toBe("logos/logo.png");
    expect(safeRelativePath("logos/../icons/check.svg")).toBe("icons/check.svg");
    expect(safeRelativePath("logos\\logo.png")).toBe("logos/logo.png");
  });

  it("refuses paths that leave the package or point at ignored folders", () => {
    expect(safeRelativePath("../secrets.txt")).toBeNull();
    expect(safeRelativePath("logos/../../secrets.txt")).toBeNull();
    expect(safeRelativePath("/etc/passwd")).toBeNull();
    expect(safeRelativePath("C:/Windows/win.ini")).toBeNull();
    expect(safeRelativePath(".")).toBeNull();
    expect(safeRelativePath(".git/config")).toBeNull();
    expect(safeRelativePath("tools/node_modules/a.js")).toBeNull();
  });
});

describe("isScript", () => {
  it("flags script files and anything under a scripts folder", () => {
    expect(isScript("build.sh")).toBe(true);
    expect(isScript("tools/convert.py")).toBe(true);
    expect(isScript("scripts/readme.md")).toBe(true);
    expect(isScript("logos/logo.png")).toBe(false);
    expect(isScript("tokens.css")).toBe(false);
  });
});

describe("findSkills", () => {
  it("finds the skill inside a single top folder with its files", () => {
    const entries: SkillFiles = new Map([
      ["northwind-brand/SKILL.md", strToU8(skillMarkdown)],
      ["northwind-brand/logos/logo.png", new Uint8Array([137, 80, 78, 71])],
    ]);
    const [found] = findSkills(entries, "upload");
    expect(found?.root).toBe("northwind-brand");
    const result = found?.result;
    expect(result && "name" in result ? result.name : null).toBe("northwind-brand");
    expect(result && "files" in result ? [...result.files.keys()].sort() : []).toEqual(["SKILL.md", "logos/logo.png"]);
  });
});

describe("readSkillArchive", () => {
  it("reads the files of a zip and drops unsafe entries", () => {
    const zip = zipSync({
      "SKILL.md": strToU8(skillMarkdown),
      "logos/logo.png": new Uint8Array([1, 2, 3]),
      "../escape.txt": strToU8("no"),
    });
    const archive = readSkillArchive(zip);
    expect(archive.ok).toBe(true);
    expect(archive.ok ? [...archive.files.keys()].sort() : []).toEqual(["SKILL.md", "logos/logo.png"]);
  });

  it("says when the archive is unreadable or too large", () => {
    expect(readSkillArchive(strToU8("not a zip"))).toEqual({ ok: false, problem: "unreadable" });
    expect(readSkillArchive(new Uint8Array(maxArchiveBytes + 1))).toEqual({ ok: false, problem: "too_large" });
    const bigFile = zipSync({ "SKILL.md": strToU8(skillMarkdown), "big.bin": new Uint8Array(maxSkillFileBytes + 1) });
    expect(readSkillArchive(bigFile)).toEqual({ ok: false, problem: "too_large" });
  });
});
