import { CommandType } from "@univerjs/core";
import { useEffect, useMemo, useReducer } from "react";
import type { Locale } from "@polen/shared/i18n";
import { parseRange } from "@polen/shared/spreadsheet";
import type { GridRange } from "../../screens/work/editable/spreadsheet/sheet-shortcuts.ts";
import type { SheetEngine } from "../../screens/work/editable/spreadsheet/sheet-tools.ts";
import type { SpreadsheetSelection } from "../../screens/work/editable/spreadsheet/sheet-toolbar.tsx";
import { readEntry, totalsOf, type Entry, type Totals } from "./cell-entry.ts";
import { cellAt } from "./grid.ts";
import { sameRange } from "./grid-spot.ts";
import type { Place } from "./place.ts";

export type Chosen = { place: Place; address: string; entry: Entry | null; totals: Totals | null };
export type SheetTab = { id: string; name: string };

export function useRevision({ api }: SheetEngine): number {
  const [revision, turn] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    let frame = 0;
    const subscription = api.addEvent(api.Event.CommandExecuted, (event) => {
      if (event.type !== CommandType.MUTATION) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(turn);
    });
    return () => {
      cancelAnimationFrame(frame);
      subscription.dispose();
    };
  }, [api]);
  return revision;
}

function readChosen(engine: SheetEngine, selection: SpreadsheetSelection, locale: Locale): Chosen | null {
  const sheet = engine.api.getActiveWorkbook()?.getSheetBySheetId(selection.sheetId);
  const parsed = parseRange(selection.range);
  if (!sheet || !parsed) return null;
  const range: GridRange = {
    startRow: parsed.start.row,
    endRow: parsed.end.row,
    startColumn: parsed.start.column,
    endColumn: parsed.end.column,
  };
  if (range.startRow >= sheet.getMaxRows() || range.startColumn >= sheet.getMaxColumns()) return null;
  const place = { sheetId: selection.sheetId, row: range.startRow, column: range.startColumn };
  const alone = sameRange(range, cellAt(sheet, place.row, place.column));
  return {
    place,
    address: selection.range,
    entry: alone ? readEntry(engine, place) : null,
    totals: alone ? null : totalsOf(engine.api, selection.sheetId, range, locale),
  };
}

export function useChosen(
  engine: SheetEngine,
  selection: SpreadsheetSelection | null,
  revision: number,
  locale: Locale,
): Chosen | null {
  return useMemo(
    () => (selection && revision >= 0 ? readChosen(engine, selection, locale) : null),
    [engine, selection, revision, locale],
  );
}

export function useSheetTabs({ api }: SheetEngine, selection: SpreadsheetSelection | null, revision: number) {
  return useMemo(() => {
    const workbook = revision >= 0 && selection ? api.getActiveWorkbook() : null;
    const tabs: SheetTab[] = (workbook?.getSheets() ?? [])
      .filter((sheet) => !sheet.isSheetHidden())
      .map((sheet) => ({ id: sheet.getSheetId(), name: sheet.getSheetName() }));
    return { tabs, active: workbook?.getActiveSheet().getSheetId() ?? null };
  }, [api, selection, revision]);
}
