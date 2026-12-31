import { z } from "zod";
import {
  maxScreenPages,
  screenKeyOf,
  type CreatePageBody,
  type CreatedPage,
  type DeletedPage,
  type ScreenPage,
  type ScreenPageList,
  type UpdatePageBody,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import { openFile, touchFile } from "./screens.ts";

export const firstPageKey = "telas";
const firstPageName = "Screens";

const PageRow = z.object({
  key: z.string(),
  name: z.string(),
  kind: z.enum(["screens", "board"]),
  sections: z.array(z.string()),
});

export type ViewerPage = { id: string; name: string; kind?: "board"; sections: string[] };

type FileSection = { key: string; name: string };

async function fileSections(sql: Sql, fileId: string): Promise<FileSection[]> {
  const result = await sql.query<{ sections: unknown; screen_sections: unknown }>(
    `SELECT f.sections,
       (SELECT COALESCE(json_agg(DISTINCT s.section), '[]'::json) FROM screens s WHERE s.file_id = f.item_id) AS screen_sections
     FROM screens_files f WHERE f.item_id = $1`,
    [fileId],
  );
  const row = result.rows[0];
  const named = z
    .array(z.object({ key: z.string(), name: z.string() }))
    .catch([])
    .parse(row?.sections);
  const used = z.array(z.string()).catch([]).parse(row?.screen_sections);
  const known = new Set(named.map((section) => section.key));
  return [...named, ...used.sort().flatMap((key) => (known.has(key) ? [] : [{ key, name: key }]))];
}

async function storedPages(sql: Sql, fileId: string): Promise<ScreenPage[]> {
  const result = await sql.query(
    "SELECT key, name, kind, sections FROM screen_pages WHERE file_id = $1 AND deleted_at IS NULL ORDER BY position, key",
    [fileId],
  );
  return result.rows.map((raw) => PageRow.parse(raw));
}

const subjectEnd = /\s+[·→|]\s+|:\s+/;

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export function subjectOf(name: string): string {
  return fold(name.split(subjectEnd)[0] ?? "");
}

function pageOfSubject(pages: readonly ScreenPage[], names: ReadonlyMap<string, string>, name: string) {
  const candidates = pages.filter((page) => page.kind !== "board");
  if (candidates.length < 2) return null;
  const subject = subjectOf(name);
  const shared = candidates
    .map((page) => ({
      page,
      count: page.sections.filter((key) => subjectOf(names.get(key) ?? key) === subject).length,
    }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)[0];
  if (shared) return shared.page;
  const folded = fold(name);
  return (
    candidates
      .filter((page) => folded === fold(page.name) || folded.startsWith(`${fold(page.name)} `))
      .sort((a, b) => b.name.length - a.name.length)[0] ?? null
  );
}

export function normalizePages(stored: readonly ScreenPage[], sections: readonly FileSection[]): ScreenPage[] {
  const known = new Set(sections.map((section) => section.key));
  const taken = new Set<string>();
  const source: readonly ScreenPage[] =
    stored.length > 0 ? stored : [{ key: firstPageKey, name: firstPageName, kind: "screens", sections: [] }];
  const pages: ScreenPage[] = source.map((page) => ({
    key: page.key,
    name: page.name,
    kind: page.kind === "board" ? "board" : "screens",
    sections:
      page.kind === "board"
        ? []
        : page.sections.filter((key) => {
            if (!known.has(key) || taken.has(key)) return false;
            taken.add(key);
            return true;
          }),
  }));
  const home = homePage(pages);
  const names = new Map(sections.map((section) => [section.key, section.name]));
  const landing = sections
    .filter((section) => !taken.has(section.key))
    .map((section) => [section.key, pageOfSubject(pages, names, section.name) ?? home] as const);
  for (const [key, page] of landing) if (page && page.kind !== "board") page.sections = [...page.sections, key];
  return pages;
}

function homePage(pages: readonly ScreenPage[]): ScreenPage | undefined {
  return pages.find((page) => page.kind !== "board") ?? pages[0];
}

export async function pagesOf(sql: Sql, fileId: string): Promise<{ pages: ScreenPage[]; stored: boolean }> {
  const [stored, sections] = await Promise.all([storedPages(sql, fileId), fileSections(sql, fileId)]);
  return { pages: normalizePages(stored, sections), stored: stored.length > 0 };
}

export async function viewerPages(sql: Sql, fileId: string): Promise<ViewerPage[] | null> {
  const { pages, stored } = await pagesOf(sql, fileId);
  if (!stored) return null;
  return pages.map((page) => ({
    id: page.key,
    name: page.name,
    ...(page.kind === "board" ? { kind: "board" as const } : {}),
    sections: page.sections,
  }));
}

export async function officialFile(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  action: "read" | "comment" | "write",
) {
  const { fileId } = await openFile(sql, caller, itemId, "read");
  if (action !== "read") await openFile(sql, caller, fileId, action);
  return fileId;
}

export async function listPages(sql: Sql, caller: DriveCaller, itemId: string): Promise<ScreenPageList> {
  const fileId = await officialFile(sql, caller, itemId, "read");
  return { pages: (await pagesOf(sql, fileId)).pages };
}

async function savePages(tx: Sql, caller: DriveCaller, fileId: string, pages: readonly ScreenPage[]): Promise<void> {
  for (const [position, page] of pages.entries()) {
    await tx.query(
      `INSERT INTO screen_pages (file_id, key, name, kind, position, sections, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (file_id, key) DO UPDATE SET name = EXCLUDED.name, position = EXCLUDED.position,
         sections = EXCLUDED.sections, deleted_at = NULL, deleted_by = NULL, updated_at = now()`,
      [fileId, page.key, page.name, page.kind, position, JSON.stringify(page.sections), caller.personId],
    );
    if (page.kind === "board") {
      await tx.query(
        "INSERT INTO screen_boards (file_id, page_key) VALUES ($1, $2) ON CONFLICT (file_id, page_key) DO NOTHING",
        [fileId, page.key],
      );
    }
  }
  await touchFile(tx, fileId);
}

async function changePages<T>(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  change: string,
  work: (tx: Sql, fileId: string, pages: ScreenPage[]) => Promise<{ result: T; page: string }>,
): Promise<T> {
  return sql.transaction(async (tx) => {
    const fileId = await officialFile(tx, caller, itemId, "write");
    const { pages } = await pagesOf(tx, fileId);
    const { result, page } = await work(tx, fileId, pages);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screens.pages_changed",
      itemId: fileId,
      details: { change, page },
    });
    return result;
  });
}

function findPage(pages: readonly ScreenPage[], key: string): number {
  const at = pages.findIndex((page) => page.key === key);
  if (at < 0) throw new DriveFailure("not_found", 404);
  return at;
}

export async function createPage(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  input: CreatePageBody,
): Promise<CreatedPage> {
  return changePages(sql, caller, itemId, "created", async (tx, fileId, pages) => {
    if (pages.length >= maxScreenPages) throw new DriveFailure("storage_full", 413);
    const taken = await tx.query<{ key: string }>("SELECT key FROM screen_pages WHERE file_id = $1", [fileId]);
    const used = new Set([...taken.rows.map((row) => row.key), ...pages.map((page) => page.key)]);
    const base = screenKeyOf(input.name).slice(0, 100).replace(/-+$/g, "") || "page";
    let key = base;
    for (let suffix = 2; used.has(key); suffix += 1) key = `${base}-${suffix}`;
    const page: ScreenPage = { key, name: input.name, kind: input.kind ?? "screens", sections: [] };
    const next = [...pages, page];
    await savePages(tx, caller, fileId, next);
    return { result: { page, pages: next }, page: key };
  });
}

export async function updatePage(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  key: string,
  input: UpdatePageBody,
): Promise<ScreenPageList> {
  return changePages(
    sql,
    caller,
    itemId,
    input.index === undefined ? "renamed" : "moved",
    async (tx, fileId, pages) => {
      const at = findPage(pages, key);
      const page = pages[at];
      if (!page) throw new DriveFailure("not_found", 404);
      if (input.name !== undefined) page.name = input.name;
      if (input.index !== undefined) {
        pages.splice(at, 1);
        pages.splice(Math.max(0, Math.min(pages.length, input.index)), 0, page);
      }
      await savePages(tx, caller, fileId, pages);
      return { result: { pages }, page: key };
    },
  );
}

export async function deletePage(sql: Sql, caller: DriveCaller, itemId: string, key: string): Promise<DeletedPage> {
  return changePages(sql, caller, itemId, "deleted", async (tx, fileId, pages) => {
    const at = findPage(pages, key);
    const gone = pages[at];
    if (!gone || pages.length === 1) throw new DriveFailure("invalid", 409);
    if (gone.kind !== "board" && !pages.some((page, index) => index !== at && page.kind !== "board")) {
      throw new DriveFailure("invalid", 409);
    }
    pages.splice(at, 1);
    const heir =
      gone.kind === "board"
        ? pages[Math.max(0, at - 1)]
        : (pages
            .slice(0, at)
            .reverse()
            .find((page) => page.kind !== "board") ?? homePage(pages));
    if (!heir) throw new DriveFailure("invalid", 409);
    if (heir.kind !== "board") heir.sections = [...heir.sections, ...gone.sections];
    await savePages(tx, caller, fileId, pages);
    await tx.query(
      `UPDATE screen_pages SET deleted_at = now(), deleted_by = $3, updated_at = now()
       WHERE file_id = $1 AND key = $2 AND deleted_at IS NULL`,
      [fileId, key, caller.personId],
    );
    return { result: { pages, movedTo: heir.key }, page: key };
  });
}

export async function moveSection(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  section: string,
  pageKey: string,
): Promise<ScreenPageList> {
  return changePages(sql, caller, itemId, "section_moved", async (tx, fileId, pages) => {
    if (!(await fileSections(tx, fileId)).some((entry) => entry.key === section)) {
      throw new DriveFailure("not_found", 404);
    }
    const target = pages[findPage(pages, pageKey)];
    if (!target) throw new DriveFailure("not_found", 404);
    if (target.kind === "board") throw new DriveFailure("invalid", 400);
    for (const page of pages) page.sections = page.sections.filter((key) => key !== section);
    target.sections.push(section);
    await savePages(tx, caller, fileId, pages);
    return { result: { pages }, page: pageKey };
  });
}
