import { createHash } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import { CompanySkillFile, maxCompanySkillBytes, type CompanyErrorCode, type SkillImportProblem } from "@polen/shared";
import {
  findSkills,
  isScript,
  parseSkillMarkdown,
  readSkillArchive,
  skillFileName,
  type SkillFiles,
} from "@polen/shared/skill-package";
import { OrgFailure } from "./directory.ts";

export type CompanySkillPackage = { name: string; description: string; body: string; files: SkillFiles };

const problemCodes = {
  too_large: "package_too_large",
  unreadable: "package_unreadable",
  no_skill: "package_no_skill",
  bad_frontmatter: "package_bad_frontmatter",
} satisfies Record<SkillImportProblem, CompanyErrorCode>;

const maxDescriptionChars = 500;

function refuse(code: CompanyErrorCode): never {
  throw new OrgFailure(code, 400);
}

export function readCompanySkillPackage(bytes: Uint8Array, fallbackName: string): CompanySkillPackage {
  const archive = readSkillArchive(bytes);
  if (!archive.ok) refuse(problemCodes[archive.problem]);
  const found = findSkills(archive.files, fallbackName);
  const only = found[0];
  if (!only) refuse("package_no_skill");
  if (found.length > 1) refuse("package_many_skills");
  if ("problem" in only.result) refuse(problemCodes[only.result.problem]);
  const { name, description, files } = only.result;
  if ([...files.keys()].some(isScript)) refuse("package_has_scripts");
  const markdown = files.get(skillFileName);
  const parsed = markdown ? parseSkillMarkdown(new TextDecoder().decode(markdown)) : null;
  if (!parsed) refuse("package_bad_frontmatter");
  if (new TextEncoder().encode(parsed.body).byteLength > maxCompanySkillBytes) refuse("skill_too_long");
  const attached: SkillFiles = new Map([...files].filter(([path]) => path !== skillFileName));
  return { name, description: description.slice(0, maxDescriptionChars), body: parsed.body, files: attached };
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function replaceSkillFiles(sql: Sql, skillId: string, files: SkillFiles): Promise<void> {
  await sql.query("DELETE FROM org_skill_files WHERE skill_id = $1", [skillId]);
  for (const [path, bytes] of files) {
    await sql.query("INSERT INTO org_skill_files (skill_id, path, sha256, size, bytes) VALUES ($1, $2, $3, $4, $5)", [
      skillId,
      path,
      digest(bytes),
      bytes.byteLength,
      Buffer.from(bytes),
    ]);
  }
}

export async function skillFileManifest(sql: Sql, skillId: string): Promise<CompanySkillFile[]> {
  const result = await sql.query("SELECT path, sha256, size FROM org_skill_files WHERE skill_id = $1 ORDER BY path", [
    skillId,
  ]);
  return result.rows.map((row) => CompanySkillFile.parse(row));
}

const BytesRow = z.object({ bytes: z.instanceof(Uint8Array) });

export async function skillFileBytes(sql: Sql, skillId: string, sha256: string): Promise<Uint8Array | null> {
  const result = await sql.query("SELECT bytes FROM org_skill_files WHERE skill_id = $1 AND sha256 = $2 LIMIT 1", [
    skillId,
    sha256,
  ]);
  return result.rows[0] ? BytesRow.parse(result.rows[0]).bytes : null;
}
