import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readPickedFolder, readPickedZip, type PickedFile } from "./skill-package.ts";

const skillMarkdown = `---
name: northwind-brand
description: "Use for every Northwind slide and document."
---

# Northwind brand
`;

const logo = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);

function picked(path: string, bytes: Uint8Array): PickedFile {
  return { path, size: bytes.byteLength, read: async () => bytes };
}

describe("a skill package picked in the console", () => {
  it("reads a folder into a zip of the skill, with its name, description and file count", async () => {
    const result = await readPickedFolder([
      picked("northwind-brand/SKILL.md", strToU8(skillMarkdown)),
      picked("northwind-brand/logos/logo.png", logo),
      picked("northwind-brand/.git/config", strToU8("[core]")),
    ]);
    expect(result).toMatchObject({
      ok: true,
      name: "northwind-brand",
      description: "Use for every Northwind slide and document.",
      files: 1,
      bytes: logo.byteLength,
    });
    if (!result.ok) throw new Error("expected a package");
    const zipped = unzipSync(new Uint8Array(await result.archive.arrayBuffer()));
    expect(Object.keys(zipped).sort()).toEqual(["SKILL.md", "logos/logo.png"]);
  });

  it("reads a zip and says what is wrong with a package the company cannot take", async () => {
    const zip = (entries: Record<string, Uint8Array>) =>
      new File([new Uint8Array(zipSync(entries))], "northwind-brand.zip", { type: "application/zip" });
    expect(await readPickedZip(zip({ "SKILL.md": strToU8(skillMarkdown), "logo.png": logo }))).toMatchObject({
      ok: true,
      files: 1,
    });
    expect(await readPickedZip(zip({ "SKILL.md": strToU8(skillMarkdown), "build.sh": strToU8("echo") }))).toEqual({
      ok: false,
      problem: "has_scripts",
    });
    expect(await readPickedZip(zip({ "logo.png": logo }))).toEqual({ ok: false, problem: "no_skill" });
    expect(
      await readPickedZip(zip({ "a/SKILL.md": strToU8(skillMarkdown), "b/SKILL.md": strToU8(skillMarkdown) })),
    ).toEqual({ ok: false, problem: "many_skills" });
    expect(await readPickedZip(zip({ "SKILL.md": strToU8(`${skillMarkdown}${"a".repeat(64 * 1024)}`) }))).toEqual({
      ok: false,
      problem: "too_long",
    });
    expect(await readPickedZip(new File([strToU8("not a zip")], "broken.zip"))).toEqual({
      ok: false,
      problem: "unreadable",
    });
  });
});
