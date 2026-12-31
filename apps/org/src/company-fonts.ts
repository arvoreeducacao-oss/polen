import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  CompanyAudience,
  canUse,
  maxCompanyFonts,
  readSkillFontCss,
  skillFontCssPath,
  type CompanyFont,
} from "@polen/shared";

const ManifestRow = z.object({ skill_id: z.string(), path: z.string(), sha256: z.string() });

async function skillFileManifests(sql: Sql, skillIds: readonly string[]): Promise<Map<string, Map<string, string>>> {
  const manifests = new Map<string, Map<string, string>>();
  if (skillIds.length === 0) return manifests;
  const result = await sql.query(
    "SELECT skill_id, path, sha256 FROM org_skill_files WHERE skill_id = ANY($1::text[])",
    [skillIds],
  );
  for (const raw of result.rows) {
    const row = ManifestRow.parse(raw);
    const files = manifests.get(row.skill_id) ?? new Map<string, string>();
    files.set(row.path, row.sha256);
    manifests.set(row.skill_id, files);
  }
  return manifests;
}

const maxFontCssBytes = 64 * 1024;

const FontCssRow = z.object({
  id: z.string(),
  audience: CompanyAudience,
  bytes: z.instanceof(Uint8Array),
});

export async function myCompanyFonts(sql: Sql, groupIds: readonly string[]): Promise<CompanyFont[]> {
  const result = await sql.query(
    `SELECT s.id, s.audience, f.bytes FROM org_skills s
     JOIN org_skill_files f ON f.skill_id = s.id AND f.path = $1
     ORDER BY s.name, s.id`,
    [skillFontCssPath],
  );
  const rows = result.rows
    .map((raw) => FontCssRow.parse(raw))
    .filter((row) => canUse(row.audience, groupIds) && row.bytes.byteLength <= maxFontCssBytes);
  const manifests = await skillFileManifests(
    sql,
    rows.map((row) => row.id),
  );
  const fonts: CompanyFont[] = [];
  const taken = new Set<string>();
  for (const row of rows) {
    if (fonts.length >= maxCompanyFonts) break;
    const files = manifests.get(row.id) ?? new Map<string, string>();
    const css = new TextDecoder().decode(row.bytes);
    for (const face of readSkillFontCss(css, files)) {
      const key = `${face.family.toLowerCase()}|${face.weight}|${face.style}`;
      if (taken.has(key) || fonts.length >= maxCompanyFonts) continue;
      taken.add(key);
      fonts.push({ ...face, skillId: row.id });
    }
  }
  return fonts;
}
