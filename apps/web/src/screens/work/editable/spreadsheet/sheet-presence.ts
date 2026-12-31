import { z } from "zod";
import { cellAddress, maxSheetColumns, maxSheetRows } from "@polen/shared/spreadsheet";
import { roomUserFrom, type RoomUser } from "../document/document-room.ts";
import { cellTarget } from "./changed-cells.ts";

export const presenceCellField = "cell";

const lineIdLimit = 64;

const PresenceCell = z.object({
  sheetId: z.string().min(1).max(200),
  row: z.number().int().min(0).max(maxSheetRows),
  column: z.number().int().min(0).max(maxSheetColumns),
  rowId: z.string().min(1).max(lineIdLimit).optional(),
  columnId: z.string().min(1).max(lineIdLimit).optional(),
});

export type PresenceCell = z.infer<typeof PresenceCell>;

export type ShownLines = ReadonlyMap<string, { rows: readonly string[]; columns: readonly string[] }>;

export type SheetPerson = { key: string; user: RoomUser; target: string };

export function presenceCellAt(sheetId: string, row: number, column: number, lines: ShownLines | null): PresenceCell {
  const sheet = lines?.get(sheetId);
  const rowId = sheet?.rows[row];
  const columnId = sheet?.columns[column];
  return { sheetId, row, column, ...(rowId ? { rowId } : {}), ...(columnId ? { columnId } : {}) };
}

function indexOf(id: string | undefined, order: readonly string[] | undefined, fallback: number): number | null {
  if (!id || !order) return fallback;
  const at = order.indexOf(id);
  return at >= 0 ? at : null;
}

function placeOf(cell: PresenceCell, lines: ShownLines | null): string | null {
  const sheet = lines?.get(cell.sheetId);
  const row = indexOf(cell.rowId, sheet?.rows, cell.row);
  const column = indexOf(cell.columnId, sheet?.columns, cell.column);
  if (row === null || column === null) return null;
  return cellTarget(cell.sheetId, cellAddress({ row, column }));
}

export function sheetPeople(
  states: ReadonlyMap<number, unknown>,
  self: { clientId: number; personId: string },
  lines: ShownLines | null,
): SheetPerson[] {
  const people: SheetPerson[] = [];
  for (const [clientId, state] of states) {
    if (clientId === self.clientId || typeof state !== "object" || state === null) continue;
    const user = roomUserFrom(state);
    if (!user || user.personId === self.personId) continue;
    const cell = PresenceCell.safeParse((state as Record<string, unknown>)[presenceCellField]);
    const target = cell.success ? placeOf(cell.data, lines) : null;
    if (target) people.push({ key: String(clientId), user, target });
  }
  return people;
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}
