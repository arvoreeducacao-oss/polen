import {
  CellValueType,
  isTextFormat,
  numfmt,
  type ICellData,
  type Nullable,
  type Workbook,
  type Worksheet,
} from "@univerjs/core";
import type { FUniver } from "@univerjs/core/facade";
import { LexerTreeBuilder } from "@univerjs/engine-formula";
import { BEFORE_CELL_EDIT, SetRangeValuesCommand, SheetInterceptorService } from "@univerjs/sheets";
import type { FWorksheet } from "@univerjs/sheets/facade";
import type { Locale } from "@polen/shared/i18n";
import type { GridRange } from "../../screens/work/editable/spreadsheet/sheet-shortcuts.ts";
import type { SheetEngine } from "../../screens/work/editable/spreadsheet/sheet-tools.ts";
import { cellText, keyboardFor, typedCell, type Keyboard } from "./cell-text.ts";
import type { Place } from "./place.ts";

export type Entry = { text: string; shown: string; isFormula: boolean; keyboard: Keyboard };
export type Totals = {
  filled: number;
  numbers: { count: number; sum: string; average: string; least: string; most: string } | null;
};

const unitId = "polen-workbook";

function locate(api: FUniver, sheetId: string): { book: Workbook; core: Worksheet; sheet: FWorksheet } | null {
  const workbook = api.getActiveWorkbook();
  const sheet = workbook?.getSheetBySheetId(sheetId);
  return workbook && sheet ? { book: workbook.getWorkbook(), core: sheet.getSheet(), sheet } : null;
}

function isNumber(cell: Nullable<ICellData>): boolean {
  if (!cell) return false;
  return cell.t === CellValueType.NUMBER || (typeof cell.v === "number" && cell.t !== CellValueType.BOOLEAN);
}

export function readEntry({ univer, api }: SheetEngine, place: Place): Entry | null {
  const found = locate(api, place.sheetId);
  if (!found) return null;
  const { book, core, sheet } = found;
  const { row, column } = place;
  const range = sheet.getRange(row, column);
  const formula = range.getFormula();
  const raw = core.getCellRaw(row, column);
  const cell = univer
    .__getInjector()
    .get(SheetInterceptorService)
    .writeCellInterceptor.fetchThroughInterceptors(BEFORE_CELL_EDIT)(core.getCell(row, column), {
    workbook: book,
    worksheet: core,
    unitId,
    subUnitId: place.sheetId,
    row,
    col: column,
    origin: raw,
  });
  const text = cellText(cell ?? null, formula);
  const above = row > 0 ? core.getCellRaw(row - 1, column) : null;
  return {
    text,
    shown: range.getDisplayValue(),
    isFormula: formula !== "",
    keyboard: keyboardFor(
      { text, isNumber: isNumber(raw), isFormula: formula !== "" },
      above ? { isNumber: isNumber(above) } : null,
    ),
  };
}

export function writeEntry({ univer, api }: SheetEngine, place: Place, typed: string): boolean {
  const found = locate(api, place.sheetId);
  if (!found) return false;
  const { book, core } = found;
  const { row, column } = place;
  const injector = univer.__getInjector();
  const raw = core.getCellRaw(row, column);
  const pattern = book.getStyles().getStyleByCell(raw)?.n?.pattern;
  const written = typedCell(typed, {
    asText: pattern !== undefined && isTextFormat(pattern),
    missingBrackets: (formula) => injector.get(LexerTreeBuilder).checkIfAddBracket(formula),
  });
  try {
    const value = injector
      .get(SheetInterceptorService)
      .onWriteCell(book, core, row, column, { ...raw, t: undefined, ...written });
    if (!value) return false;
    return api.syncExecuteCommand(SetRangeValuesCommand.id, {
      unitId,
      subUnitId: place.sheetId,
      range: { startRow: row, endRow: row, startColumn: column, endColumn: column },
      value,
    });
  } catch {
    return false;
  }
}

export function totalsOf(api: FUniver, sheetId: string, range: GridRange, locale: Locale): Totals | null {
  const found = locate(api, sheetId);
  if (!found) return null;
  const { book, core } = found;
  let pattern: string | undefined;
  let filled = 0;
  let count = 0;
  let sum = 0;
  let least = Number.POSITIVE_INFINITY;
  let most = Number.NEGATIVE_INFINITY;
  const add = (cell: Nullable<ICellData>) => {
    if (cell?.v === null || cell?.v === undefined || cell.v === "") return;
    filled += 1;
    const value = isNumber(cell) ? Number(cell.v) : Number.NaN;
    if (!Number.isFinite(value)) return;
    pattern ??= book.getStyles().getStyleByCell(cell)?.n?.pattern;
    count += 1;
    sum += value;
    least = Math.min(least, value);
    most = Math.max(most, value);
  };
  const cells = core.getCellMatrix();
  const endRow = Math.min(range.endRow, core.getRowCount() - 1);
  const endColumn = Math.min(range.endColumn, core.getColumnCount() - 1);
  for (let row = range.startRow; row <= endRow; row += 1) {
    const line = cells.getRow(row);
    if (!line) continue;
    for (let column = range.startColumn; column <= endColumn; column += 1) add(line[column]);
  }
  if (count === 0) return { filled, numbers: null };
  const plain = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const shown = (value: number) =>
    pattern && !isTextFormat(pattern)
      ? numfmt.format(pattern, value, { locale: locale === "pt-BR" ? "pt" : "en" })
      : plain.format(value);
  return {
    filled,
    numbers: { count, sum: shown(sum), average: shown(sum / count), least: shown(least), most: shown(most) },
  };
}
