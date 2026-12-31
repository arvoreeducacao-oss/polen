import { z } from "zod";
import {
  maxScreenBoardBytes,
  type ScreenBoard,
  type ScreenBoardChange,
  type ScreenBoardSame,
  type ScreenPage,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure } from "./items.ts";
import { BoardImageError, prepareBoardImages, storedBoardImage } from "./screen-board-images.ts";
import { officialFile, pagesOf } from "./screen-pages.ts";
import {
  IMAGE_FILE,
  MAX_ITEMS,
  cleanItem,
  expandOps,
  nearFilter,
  summarize,
  type Board,
  type BoardEnd,
  type BoardItem,
  type BoardItems,
  type BoardSummary,
  type BoardWhere,
} from "@arvoreeducacao/screenbook/viewer-beta/board-model.js";

const BoardRow = z.object({ rev: z.coerce.number().int(), items: z.record(z.string(), z.unknown()) });

export class BoardOpsError extends Error {
  readonly kind: "invalid" | "full";

  constructor(message: string, kind: "invalid" | "full" = "invalid") {
    super(message);
    this.kind = kind;
  }
}

function endId(end: BoardEnd | undefined): string | undefined {
  return end && "id" in end ? end.id : undefined;
}

function loops(item: BoardItem, items: BoardItems): boolean {
  if (item.type !== "connector") return false;
  return [item.from, item.to].some((end) => {
    const id = endId(end);
    return id !== undefined && (id === item.id || items[id]?.type === "connector");
  });
}

export function cleanBoardItems(raw: unknown, warnings: string[] = []): BoardItems {
  const items: BoardItems = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return items;
  for (const [id, entry] of Object.entries(raw).slice(0, MAX_ITEMS)) {
    if (!/^[\w-]{1,40}$/.test(id) || typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      warnings.push(`board item ${id.slice(0, 40)} is not readable`);
      continue;
    }
    try {
      items[id] = cleanItem(entry as Record<string, unknown>, id);
    } catch {
      warnings.push(`board item ${id} has an unknown type or no link`);
    }
  }
  for (const item of Object.values(items)) {
    if (!loops(item, items)) continue;
    for (const side of ["from", "to"] as const) {
      const id = endId(item[side]);
      if (id && (id === item.id || items[id]?.type === "connector")) item[side] = { x: 0, y: 0 };
    }
  }
  return items;
}

function expanded(board: Board, ops: unknown, by: string) {
  let result: ReturnType<typeof expandOps>;
  try {
    result = expandOps(board, ops, { by });
  } catch (error) {
    const message = error instanceof Error ? error.message : "the board could not take these ops";
    throw new BoardOpsError(message, /at most \d+ items|would pass the \d+ items/.test(message) ? "full" : "invalid");
  }
  for (const op of result.ops) {
    const id = op.op === "add" ? op.item.id : op.op === "update" ? op.id : null;
    const item = id ? result.items[id] : undefined;
    if (item && loops(item, result.items))
      throw new BoardOpsError("a connector joins items, not itself or another connector");
  }
  return result;
}

export function boardPageOf(pages: readonly ScreenPage[], ref: string): ScreenPage {
  const wanted = ref.trim().toLowerCase();
  const page = pages.find((entry) => entry.key === ref) ?? pages.find((entry) => entry.name.toLowerCase() === wanted);
  if (!page) {
    const boards = pages.filter((entry) => entry.kind === "board").map((entry) => `${entry.key} (${entry.name})`);
    throw new BoardOpsError(`no board called "${ref}"; boards: ${boards.join(", ") || "none yet, create one"}`);
  }
  if (page.kind !== "board") throw new BoardOpsError(`"${page.name}" is a page of screens, not a board`);
  return page;
}

async function boardRow(sql: Sql, fileId: string, key: string, lock: boolean): Promise<Board> {
  const result = await sql.query(
    `SELECT rev, items FROM screen_boards WHERE file_id = $1 AND page_key = $2${lock ? " FOR UPDATE" : ""}`,
    [fileId, key],
  );
  const raw = result.rows[0];
  if (!raw) return { rev: 0, items: {} };
  const row = BoardRow.parse(raw);
  return { rev: row.rev, items: row.items as BoardItems };
}

export async function listBoards(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
): Promise<{ key: string; name: string }[]> {
  const fileId = await officialFile(sql, caller, itemId, "read");
  return (await pagesOf(sql, fileId)).pages
    .filter((page) => page.kind === "board")
    .map((page) => ({ key: page.key, name: page.name }));
}

export async function readBoard(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  ref: string,
  since?: number,
): Promise<ScreenBoard | ScreenBoardSame> {
  const fileId = await officialFile(sql, caller, itemId, "read");
  const page = boardPageOf((await pagesOf(sql, fileId)).pages, ref);
  const board = await boardRow(sql, fileId, page.key, false);
  if (since !== undefined && since === board.rev) return { page: page.key, rev: board.rev, same: true };
  return { page: page.key, name: page.name, rev: board.rev, items: board.items };
}

export type BoardFilter = { section?: string; near?: readonly number[]; where?: BoardWhere; ids?: readonly string[] };

export async function boardSummary(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  ref: string,
  filter: BoardFilter = {},
): Promise<{ page: string; name: string } & BoardSummary> {
  const fileId = await officialFile(sql, caller, itemId, "read");
  const page = boardPageOf((await pagesOf(sql, fileId)).pages, ref);
  const board = await boardRow(sql, fileId, page.key, false);
  let narrowed: Board;
  try {
    narrowed = nearFilter(board, filter);
  } catch (error) {
    throw new BoardOpsError(error instanceof Error ? error.message : "nothing matches on this board");
  }
  return { page: page.key, name: page.name, ...summarize(narrowed, { all: board.items }) };
}

function boardAuthor(caller: DriveCaller): string {
  return (caller.app?.name ?? caller.name ?? caller.email).slice(0, 80);
}

export async function writeBoard(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  ref: string,
  ops: unknown,
): Promise<ScreenBoardChange> {
  return sql.transaction(async (tx) => {
    const fileId = await officialFile(tx, caller, itemId, "write");
    const page = boardPageOf((await pagesOf(tx, fileId)).pages, ref);
    await tx.query(
      "INSERT INTO screen_boards (file_id, page_key) VALUES ($1, $2) ON CONFLICT (file_id, page_key) DO NOTHING",
      [fileId, page.key],
    );
    const board = await boardRow(tx, fileId, page.key, true);
    let prepared: unknown;
    try {
      prepared = await prepareBoardImages(tx, store, caller, fileId, page.key, ops);
    } catch (error) {
      if (error instanceof BoardImageError) throw new BoardOpsError(error.message);
      throw error;
    }
    const result = expanded(board, prepared, boardAuthor(caller));
    if (result.ops.length === 0) {
      return { page: page.key, rev: board.rev, ops: [], refs: result.refs, copies: result.copies };
    }
    const items = JSON.stringify(result.items);
    if (items.length > maxScreenBoardBytes) throw new DriveFailure("storage_full", 413);
    const rev = board.rev + 1;
    await tx.query(
      "UPDATE screen_boards SET rev = $3, items = $4, updated_by = $5, updated_at = now() WHERE file_id = $1 AND page_key = $2",
      [fileId, page.key, rev, items, caller.personId],
    );
    return { page: page.key, rev, ops: result.ops, refs: result.refs, copies: result.copies };
  });
}

export async function readBoardImage(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  ref: string,
  file: string,
): Promise<{ bytes: Uint8Array; mediaType: string }> {
  if (!IMAGE_FILE.test(file)) throw new DriveFailure("not_found", 404);
  const fileId = await officialFile(sql, caller, itemId, "read");
  const pages = (await pagesOf(sql, fileId)).pages;
  if (!pages.some((page) => page.kind === "board" && page.key === ref)) throw new DriveFailure("not_found", 404);
  const image = await storedBoardImage(sql, store, fileId, file);
  if (!image) throw new DriveFailure("not_found", 404);
  return image;
}
