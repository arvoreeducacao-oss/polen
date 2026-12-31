import { mkdirSync } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { eq } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { Skill, SkillDetail, SkillSource } from "@polen/shared";
import type { Database } from "../../../db/client.ts";
import { newId, nowIso } from "../../../ids.ts";
import {
  isScript,
  parseSkillMarkdown,
  safeRelativePath,
  skillFileName,
  type SkillPackage,
} from "@polen/shared/skill-package";

export const skills = sqliteTable("skills", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  source: text("source").$type<SkillSource>().notNull(),
  sourceRef: text("source_ref"),
  enabled: integer("enabled", { mode: "boolean" }).notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type SkillRow = typeof skills.$inferSelect;

export class SkillError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

async function listFiles(root: string, base = root): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const entry of entries) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) found.push(...(await listFiles(full, base)));
    else if (entry.isFile()) found.push(relative(base, full).split(sep).join("/"));
  }
  return found.sort();
}

export class SkillStore {
  private readonly db: Database;
  private readonly root: string;

  constructor(options: { db: Database; dataDir: string }) {
    this.db = options.db;
    this.root = join(options.dataDir, "skills");
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
  }

  async list(): Promise<SkillRow[]> {
    return this.db.select().from(skills).orderBy(skills.name);
  }

  async get(id: string): Promise<SkillRow | null> {
    const rows = await this.db.select().from(skills).where(eq(skills.id, id)).limit(1);
    return rows[0] ?? null;
  }

  async byName(name: string): Promise<SkillRow | null> {
    const rows = await this.db.select().from(skills).where(eq(skills.name, name)).limit(1);
    return rows[0] ?? null;
  }

  async save(pack: SkillPackage, source: SkillSource, sourceRef: string | null): Promise<SkillRow> {
    const existing = await this.byName(pack.name);
    const now = nowIso();
    const id = existing?.id ?? newId("skl");
    const folder = this.folder(id);
    await rm(folder, { recursive: true, force: true });
    for (const [path, bytes] of pack.files) {
      const safe = safeRelativePath(path);
      if (!safe) continue;
      const target = join(folder, safe);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, bytes, { mode: 0o600 });
    }
    if (existing) {
      await this.db
        .update(skills)
        .set({ description: pack.description, source, sourceRef, updatedAt: now })
        .where(eq(skills.id, id));
    } else {
      await this.db.insert(skills).values({
        id,
        name: pack.name,
        description: pack.description,
        source,
        sourceRef,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      });
    }
    const saved = await this.get(id);
    if (!saved) throw new SkillError("not_found");
    return saved;
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.db.update(skills).set({ enabled, updatedAt: nowIso() }).where(eq(skills.id, id));
  }

  async writeContent(row: SkillRow, content: string): Promise<SkillRow> {
    const parsed = parseSkillMarkdown(content);
    if (!parsed) throw new SkillError("bad_frontmatter");
    if (parsed.name && parsed.name.toLowerCase() !== row.name) throw new SkillError("name_changed");
    await mkdir(this.folder(row.id), { recursive: true, mode: 0o700 });
    await writeFile(join(this.folder(row.id), skillFileName), content, { mode: 0o600 });
    await this.db
      .update(skills)
      .set({ description: parsed.description, updatedAt: nowIso() })
      .where(eq(skills.id, row.id));
    return (await this.get(row.id)) ?? row;
  }

  async remove(id: string): Promise<void> {
    await rm(this.folder(id), { recursive: true, force: true });
    await this.db.delete(skills).where(eq(skills.id, id));
  }

  async content(row: SkillRow): Promise<string> {
    return readFile(join(this.folder(row.id), skillFileName), "utf8").catch(() => "");
  }

  async readFile(row: SkillRow, path: string): Promise<Uint8Array | null> {
    const safe = safeRelativePath(path);
    if (!safe) return null;
    const folder = resolve(this.folder(row.id));
    const target = resolve(folder, safe);
    if (!target.startsWith(`${folder}${sep}`)) return null;
    const info = await stat(target).catch(() => null);
    if (!info?.isFile()) return null;
    return readFile(target);
  }

  async files(row: SkillRow): Promise<string[]> {
    return (await listFiles(this.folder(row.id))).filter((path) => path !== skillFileName);
  }

  async toPublic(row: SkillRow): Promise<Skill> {
    const files = await this.files(row);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      source: row.source,
      sourceRef: row.sourceRef,
      enabled: row.enabled,
      hasScripts: files.some(isScript),
      files: files.slice(0, 100),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async toDetail(row: SkillRow): Promise<SkillDetail> {
    return { ...(await this.toPublic(row)), content: await this.content(row) };
  }

  private folder(id: string): string {
    return join(this.root, id);
  }
}
