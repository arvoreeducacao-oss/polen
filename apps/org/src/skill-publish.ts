import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  maxSkillPublishKeys,
  skillPublishKeyPattern,
  type CreatedSkillPublishKey,
  type PublishedSkill,
  type SkillPublishKey,
} from "@polen/shared";
import { OrgFailure, newOrgId } from "./directory.ts";
import { orgSkillPublishLockKey } from "./migrations.ts";
import { replaceSkillFiles, type CompanySkillPackage } from "./skill-files.ts";

const skillPublishKeyPrefix = "psk_";
const keyUseGraceMs = 60_000;
const managedByAutomation = "automation";

const KeyRow = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  created_by: z.string(),
  created_by_name: z.string().nullable(),
  created_by_email: z.string(),
  created_at: z.coerce.date(),
  last_used_at: z.coerce.date().nullable(),
  revoked_at: z.coerce.date().nullable(),
});

const selectKeys = `SELECT k.id, k.name, k.prefix, k.created_by, p.name AS created_by_name, p.email AS created_by_email,
    k.created_at, k.last_used_at, k.revoked_at
  FROM org_skill_publish_keys k JOIN org_people p ON p.id = k.created_by`;

function keyView(raw: unknown): SkillPublishKey {
  const row = KeyRow.parse(raw);
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdBy: { id: row.created_by, name: row.created_by_name ?? row.created_by_email },
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    revokedAt: row.revoked_at?.toISOString() ?? null,
  };
}

function hashSkillPublishKey(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function listSkillPublishKeys(sql: Sql): Promise<SkillPublishKey[]> {
  return (await sql.query(`${selectKeys} ORDER BY k.created_at`)).rows.map(keyView);
}

export async function createSkillPublishKey(
  sql: Sql,
  input: { name: string; createdBy: string },
): Promise<CreatedSkillPublishKey> {
  const token = `${skillPublishKeyPrefix}${randomBytes(32).toString("base64url")}`;
  const id = newOrgId();
  await sql.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1::int, 0)", [orgSkillPublishLockKey]);
    const live = await tx.query<{ total: string | number }>(
      "SELECT count(*) AS total FROM org_skill_publish_keys WHERE revoked_at IS NULL",
    );
    if (Number(live.rows[0]?.total ?? 0) >= maxSkillPublishKeys) throw new OrgFailure("key_limit", 409);
    await tx.query(
      "INSERT INTO org_skill_publish_keys (id, name, hash, prefix, created_by) VALUES ($1, $2, $3, $4, $5)",
      [id, input.name, hashSkillPublishKey(token), token.slice(0, 8), input.createdBy],
    );
  });
  const created = await sql.query(`${selectKeys} WHERE k.id = $1`, [id]);
  return { ...keyView(created.rows[0]), token };
}

export async function revokeSkillPublishKey(sql: Sql, id: string, now: Date): Promise<SkillPublishKey> {
  const result = await sql.query(
    "UPDATE org_skill_publish_keys SET revoked_at = COALESCE(revoked_at, $2) WHERE id = $1 RETURNING id",
    [id, now.toISOString()],
  );
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  return keyView((await sql.query(`${selectKeys} WHERE k.id = $1`, [id])).rows[0]);
}

export type AuthenticatedSkillKey = { keyId: string; name: string; prefix: string; createdBy: string };

const AuthRow = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  created_by: z.string(),
  last_used_at: z.coerce.date().nullable(),
});

export async function authenticateSkillPublishKey(
  sql: Sql,
  token: string,
  now: Date,
): Promise<AuthenticatedSkillKey | null> {
  if (!skillPublishKeyPattern.test(token)) return null;
  const result = await sql.query(
    `SELECT k.id, k.name, k.prefix, k.created_by, k.last_used_at
     FROM org_skill_publish_keys k JOIN org_people p ON p.id = k.created_by
     WHERE k.hash = $1 AND k.revoked_at IS NULL AND p.active AND p.role = 'admin'`,
    [hashSkillPublishKey(token)],
  );
  if (!result.rows[0]) return null;
  const row = AuthRow.parse(result.rows[0]);
  if (!row.last_used_at || now.getTime() - row.last_used_at.getTime() > keyUseGraceMs) {
    await sql.query("UPDATE org_skill_publish_keys SET last_used_at = $2 WHERE id = $1", [row.id, now.toISOString()]);
  }
  return { keyId: row.id, name: row.name, prefix: row.prefix, createdBy: row.created_by };
}

const ManagedRow = z.object({
  id: z.string(),
  description: z.string(),
  body: z.string(),
  mode: z.enum(["always", "optional"]),
  version: z.number().int(),
  managed_by: z.string().nullable(),
  files: z.array(z.object({ path: z.string(), sha256: z.string() })),
});

const selectByName = `SELECT s.id, s.description, s.body, s.mode, s.version, s.managed_by,
    COALESCE(
      (SELECT json_agg(json_build_object('path', f.path, 'sha256', f.sha256) ORDER BY f.path)
        FROM org_skill_files f WHERE f.skill_id = s.id),
      '[]'::json
    ) AS files
  FROM org_skills s WHERE lower(s.name) = lower($1)`;

function sameFiles(stored: { path: string; sha256: string }[], incoming: CompanySkillPackage["files"]): boolean {
  if (stored.length !== incoming.size) return false;
  return stored.every((file) => {
    const bytes = incoming.get(file.path);
    return bytes !== undefined && createHash("sha256").update(bytes).digest("hex") === file.sha256;
  });
}

export async function publishManagedSkill(
  sql: Sql,
  input: { name: string; mode: "always" | "optional"; package: CompanySkillPackage },
  publishedBy: string,
): Promise<PublishedSkill & { id: string; created: boolean }> {
  return sql.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1::int, hashtext(lower($2::text)))", [
      orgSkillPublishLockKey,
      input.name,
    ]);
    const found = await tx.query(selectByName, [input.name]);
    const existing = found.rows[0] ? ManagedRow.parse(found.rows[0]) : null;
    if (existing && existing.managed_by === null) throw new OrgFailure("name_taken", 409);
    if (existing) {
      const unchanged =
        existing.body === input.package.body &&
        existing.mode === input.mode &&
        existing.description === input.package.description &&
        sameFiles(existing.files, input.package.files);
      if (unchanged)
        return { id: existing.id, name: input.name, version: existing.version, changed: false, created: false };
      await tx.query(
        `UPDATE org_skills SET description = $2, body = $3, mode = $5, published_by = $4, published_at = now(), version = version + 1
         WHERE id = $1`,
        [existing.id, input.package.description, input.package.body, publishedBy, input.mode],
      );
      await replaceSkillFiles(tx, existing.id, input.package.files);
      return { id: existing.id, name: input.name, version: existing.version + 1, changed: true, created: false };
    }
    const id = newOrgId();
    await tx.query(
      `INSERT INTO org_skills (id, name, description, body, mode, audience, published_by, managed_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        input.name,
        input.package.description,
        input.package.body,
        input.mode,
        JSON.stringify({ everyone: true }),
        publishedBy,
        managedByAutomation,
      ],
    );
    await replaceSkillFiles(tx, id, input.package.files);
    return { id, name: input.name, version: 1, changed: true, created: true };
  });
}

export async function removeManagedSkill(sql: Sql, name: string): Promise<{ id: string; name: string } | null> {
  const result = await sql.query(
    "DELETE FROM org_skills WHERE lower(name) = lower($1) AND managed_by IS NOT NULL RETURNING id, name",
    [name],
  );
  const row = result.rows[0] as { id: string; name: string } | undefined;
  return row ? { id: row.id, name: row.name } : null;
}

export async function listManagedSkills(sql: Sql): Promise<{ name: string; version: number }[]> {
  const result = await sql.query("SELECT name, version FROM org_skills WHERE managed_by IS NOT NULL ORDER BY name");
  return result.rows.map((raw) => z.object({ name: z.string(), version: z.number().int() }).parse(raw));
}
