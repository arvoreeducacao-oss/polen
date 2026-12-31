import { z } from "zod";
import {
  ScreenKey,
  maxScreenGuideChangeChars,
  maxScreenGuideChars,
  maxScreenPageNameLength,
  maxScreenPages,
  screenKeyOf,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { cleanBoardItems } from "../screen-boards.ts";
import type { BoardItems } from "@arvoreeducacao/screenbook/viewer-beta/board-model.js";
import type { DriveCaller } from "../auth.ts";
import type { BlobStore } from "../blob-store.ts";
import { importBoardImage } from "../screen-board-images.ts";
import type { ScreenbookStore, StoredObject } from "./store.ts";

const GuideRecord = z.object({
  text: z.string().default(""),
  updatedBy: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
  changes: z
    .array(z.object({ by: z.string().optional(), at: z.string(), change: z.string().nullable().optional() }))
    .default([]),
});

export type PlannedGuideChange = { by: string; at: string; change: string | null };

const StoredPages = z.object({
  pages: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        kind: z.string().optional(),
        sections: z.array(z.string()).optional(),
      }),
    )
    .optional(),
});

const StoredBoard = z.object({ rev: z.number().int().nonnegative().default(0), items: z.unknown() });

export type PlannedGuide = { text: string; changes: PlannedGuideChange[] };

export type PlannedPage = { key: string; source: string; name: string; kind: "screens" | "board"; sections: string[] };

export type PlannedBoard = { page: string; rev: number; items: BoardItems; images: StoredObject[] };

export type PlannedCanvas = { guide: PlannedGuide | null; pages: PlannedPage[]; boards: PlannedBoard[] };

export type CanvasSummary = {
  guide: { chars: number; changes: number } | null;
  pages: number;
  boards: { page: string; items: number; images: number }[];
};

export type CanvasImportResult = { guide: number; pages: number; boards: number; images: number };

export type CanvasAuthor = { id: string; legacy: string | null };

export type CanvasAuthors = {
  person: (label: string | null) => CanvasAuthor;
  agent: (label: string) => CanvasAuthor;
  madeBy: (label: string) => [string, string | null];
};

function parseJson<T>(schema: z.ZodType<T>, bytes: Uint8Array | null): T | null {
  if (!bytes) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function at(value: string | null | undefined): string {
  const parsed = value ? new Date(value) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : new Date(0).toISOString();
}

async function planGuide(store: ScreenbookStore, product: string, warnings: string[]): Promise<PlannedGuide | null> {
  const bytes = await store.read(`${product}/guide.json`);
  if (!bytes) return null;
  const record = parseJson(GuideRecord, bytes);
  if (!record) {
    warnings.push("unreadable guide.json");
    return null;
  }
  const text = record.text.trim();
  if (text.length > maxScreenGuideChars) warnings.push(`the guide has ${text.length} characters and is cut to fit`);
  const changes = record.changes.map((entry) => ({
    by: entry.by?.trim() || "unknown",
    at: at(entry.at),
    change: entry.change?.trim().slice(0, maxScreenGuideChangeChars) || null,
  }));
  if (changes.length === 0 && (text || record.updatedAt)) {
    changes.push({ by: record.updatedBy?.trim() || "unknown", at: at(record.updatedAt), change: null });
  }
  if (!text && changes.length === 0) return null;
  return { text: text.slice(0, maxScreenGuideChars), changes: changes.reverse() };
}

function keyOf(raw: string): string | null {
  if (ScreenKey.safeParse(raw).success) return raw;
  const key = screenKeyOf(raw);
  return ScreenKey.safeParse(key).success ? key : null;
}

async function planPages(store: ScreenbookStore, product: string, warnings: string[]): Promise<PlannedPage[]> {
  const project = parseJson(StoredPages, await store.read(`${product}/project.json`));
  const pages: PlannedPage[] = [];
  const taken = new Set<string>();
  for (const page of project?.pages ?? []) {
    const key = keyOf(page.id);
    if (!key || taken.has(key)) {
      warnings.push(`page ${page.id} cannot become a key and is left out`);
      continue;
    }
    if (pages.length >= maxScreenPages) {
      warnings.push(`page ${page.id} is over the ${maxScreenPages} pages a file keeps and is left out`);
      continue;
    }
    taken.add(key);
    const kind = page.kind === "board" ? "board" : "screens";
    pages.push({
      key,
      source: page.id,
      name: page.name?.trim().slice(0, maxScreenPageNameLength) || key,
      kind,
      sections: kind === "board" ? [] : [...new Set((page.sections ?? []).flatMap((section) => keyOf(section) ?? []))],
    });
  }
  return pages;
}

async function planBoards(
  store: ScreenbookStore,
  product: string,
  pages: readonly PlannedPage[],
  warnings: string[],
): Promise<PlannedBoard[]> {
  const boards: PlannedBoard[] = [];
  const stored = await store.list(`${product}/boards/`);
  for (const page of pages.filter((entry) => entry.kind === "board")) {
    const object = stored.find((entry) => entry.key === `${product}/boards/${page.source}.json`);
    const images = stored.filter((entry) => entry.key.startsWith(`${product}/boards/${page.source}/images/`));
    if (!object) {
      boards.push({ page: page.key, rev: 0, items: {}, images: [] });
      continue;
    }
    const record = parseJson(StoredBoard, await store.read(object.key));
    if (!record) {
      warnings.push(`unreadable board ${page.key}`);
      boards.push({ page: page.key, rev: 0, items: {}, images: [] });
      continue;
    }
    const items = cleanBoardItems(record.items, warnings);
    const files = new Set(images.map((entry) => entry.key.split("/").pop()));
    for (const item of Object.values(items)) {
      if (item.type === "screen" && item.screen) item.screen = keyOf(item.screen) ?? item.screen;
      if (item.type === "image" && item.src && !files.has(item.src)) {
        warnings.push(`board ${page.key} image ${item.src} is missing from the store`);
      }
    }
    boards.push({ page: page.key, rev: record.rev, items, images });
  }
  for (const object of stored) {
    const id = /\/boards\/([^/]+)\.json$/.exec(object.key)?.[1];
    if (id && !pages.some((page) => page.kind === "board" && page.source === id)) {
      warnings.push(`board ${id} has no page and is left out`);
    }
  }
  return boards;
}

export async function planCanvas(store: ScreenbookStore, product: string, warnings: string[]): Promise<PlannedCanvas> {
  const pages = await planPages(store, product, warnings);
  return {
    guide: await planGuide(store, product, warnings),
    pages,
    boards: await planBoards(store, product, pages, warnings),
  };
}

export function summarizeCanvas(canvas: PlannedCanvas): CanvasSummary {
  return {
    guide: canvas.guide ? { chars: canvas.guide.text.length, changes: canvas.guide.changes.length } : null,
    pages: canvas.pages.length,
    boards: canvas.boards.map((board) => ({
      page: board.page,
      items: Object.keys(board.items).length,
      images: board.images.length,
    })),
  };
}

async function importGuide(tx: Sql, fileId: string, guide: PlannedGuide, authors: CanvasAuthors): Promise<number> {
  for (const [index, change] of guide.changes.entries()) {
    const [kind, model] = authors.madeBy(change.by);
    const author = kind === "ai" ? authors.agent(change.by) : authors.person(change.by);
    await tx.query(
      `INSERT INTO screen_guide_versions (file_id, number, text, change, author_id, legacy_author, made_by, made_by_model, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        fileId,
        index + 1,
        index === guide.changes.length - 1 ? guide.text : null,
        change.change,
        author.id,
        author.legacy,
        kind,
        model,
        change.at,
      ],
    );
  }
  return guide.changes.length;
}

async function importPages(tx: Sql, fileId: string, canvas: PlannedCanvas, importer: string): Promise<number> {
  for (const [position, page] of canvas.pages.entries()) {
    await tx.query(
      `INSERT INTO screen_pages (file_id, key, name, kind, position, sections, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [fileId, page.key, page.name, page.kind, position, JSON.stringify(page.sections), importer],
    );
  }
  for (const board of canvas.boards) {
    await tx.query(
      "INSERT INTO screen_boards (file_id, page_key, rev, items, updated_by) VALUES ($1, $2, $3, $4, $5)",
      [fileId, board.page, board.rev, JSON.stringify(board.items), importer],
    );
  }
  return canvas.pages.length;
}

export type CanvasSources = { source: ScreenbookStore; blobs: BlobStore; importer: DriveCaller };

async function importBoardImages(
  tx: Sql,
  fileId: string,
  canvas: PlannedCanvas,
  sources: CanvasSources,
  skipped: string[],
): Promise<number> {
  let count = 0;
  for (const board of canvas.boards) {
    for (const object of board.images) {
      const bytes = await sources.source.read(object.key);
      if (!bytes) {
        skipped.push(`board ${board.page}: ${object.key} disappeared from the store`);
        continue;
      }
      try {
        await importBoardImage(tx, sources.blobs, sources.importer, fileId, board.page, bytes);
        count += 1;
      } catch {
        skipped.push(`board ${board.page}: ${object.key} is not a picture the Drive keeps`);
      }
    }
  }
  return count;
}

export async function importCanvas(
  tx: Sql,
  fileId: string,
  canvas: PlannedCanvas,
  authors: CanvasAuthors,
  sources: CanvasSources,
  skipped: string[],
): Promise<CanvasImportResult> {
  return {
    guide: canvas.guide ? await importGuide(tx, fileId, canvas.guide, authors) : 0,
    pages: await importPages(tx, fileId, canvas, sources.importer.personId),
    boards: canvas.boards.length,
    images: await importBoardImages(tx, fileId, canvas, sources, skipped),
  };
}
