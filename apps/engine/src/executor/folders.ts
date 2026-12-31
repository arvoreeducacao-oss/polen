import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import { asc, eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { executorFolderLimit, type ExecutorFolder, type ExecutorFolderFailure } from "@polen/shared";
import type { Database } from "../db/client.ts";
import { newId } from "../ids.ts";

export const executorFolders = sqliteTable("executor_folders", {
  id: text("id").primaryKey(),
  path: text("path").notNull().unique(),
  name: text("name").notNull(),
  addedAt: text("added_at").notNull(),
});

export class ExecutorFolderError extends Error {
  readonly code: ExecutorFolderFailure;
  constructor(code: ExecutorFolderFailure) {
    super(code);
    this.name = "ExecutorFolderError";
    this.code = code;
  }
}

function expandHome(input: string, home: string): string {
  if (input === "~") return home;
  return input.startsWith("~/") ? join(home, input.slice(2)) : input;
}

function contains(outer: string, inner: string): boolean {
  return inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);
}

async function realOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

export class ExecutorFolders {
  private readonly db: Database;
  private readonly home: string;
  private readonly worktrees: string | null;
  private readonly listeners = new Set<() => void>();

  constructor(db: Database, options: { home?: string; worktrees?: string } = {}) {
    this.db = db;
    this.home = options.home ?? homedir();
    this.worktrees = options.worktrees ?? null;
  }

  worktreeLocation(): Promise<string | null> {
    return Promise.resolve(this.worktrees);
  }

  async worktreeArea(): Promise<string | null> {
    return this.worktrees ? realOrNull(this.worktrees) : null;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async list(): Promise<ExecutorFolder[]> {
    const rows = await this.db.select().from(executorFolders).orderBy(asc(executorFolders.addedAt));
    return rows.map(({ id, name, path }) => ({ id, name, path }));
  }

  async add(input: string, now = new Date()): Promise<ExecutorFolder> {
    const expanded = expandHome(input.trim(), this.home);
    if (!isAbsolute(expanded)) throw new ExecutorFolderError("folder_missing");
    const real = await realOrNull(resolve(expanded));
    if (!real) throw new ExecutorFolderError("folder_missing");
    const info = await stat(real).catch(() => null);
    if (!info) throw new ExecutorFolderError("folder_missing");
    if (!info.isDirectory()) throw new ExecutorFolderError("folder_not_directory");
    const home = (await realOrNull(this.home)) ?? this.home;
    if (contains(real, home)) throw new ExecutorFolderError("folder_too_broad");
    const current = await this.list();
    const known = current.find((folder) => folder.path === real);
    if (known) return known;
    if (current.length >= executorFolderLimit) throw new ExecutorFolderError("too_many_folders");
    const folder = { id: newId("fld"), name: basename(real) || real, path: real };
    await this.db.insert(executorFolders).values({ ...folder, addedAt: now.toISOString() });
    this.changed();
    return folder;
  }

  async remove(id: string): Promise<void> {
    await this.db.delete(executorFolders).where(eq(executorFolders.id, id));
    this.changed();
  }

  async rootFor(requested: string): Promise<string | null> {
    if (!isAbsolute(requested) || requested.includes("\0")) return null;
    const real = await realOrNull(requested);
    if (!real) return null;
    const area = await this.worktreeArea();
    if (area && real !== area && contains(area, real)) return real;
    for (const folder of await this.list()) {
      const shared = await realOrNull(folder.path);
      if (shared && contains(shared, real)) return real;
    }
    return null;
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
