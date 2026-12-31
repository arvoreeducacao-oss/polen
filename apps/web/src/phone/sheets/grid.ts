import type { FUniver } from "@univerjs/core/facade";
import { SetScrollRelativeCommand } from "@univerjs/sheets-ui";
import type { FWorksheet } from "@univerjs/sheets/facade";
import { gridOf, type Grid } from "../../screens/work/editable/spreadsheet/sheet-cell-boxes.ts";
import type { GridRange } from "../../screens/work/editable/spreadsheet/sheet-shortcuts.ts";
import type { Point } from "../zoom-view.ts";
import { aroundMerges, scrollToShow, type GridShape } from "./grid-spot.ts";
import type { Place } from "./place.ts";

export function activeSheet(api: FUniver): FWorksheet | null {
  return api.getActiveWorkbook()?.getActiveSheet() ?? null;
}

export function shapeOf({ sheet, view, zoom, widthOf, heightOf }: Grid): GridShape {
  return {
    zoom,
    rows: {
      header: view.headerHeight,
      frozen: view.frozenRows,
      scroll: view.scrollY,
      count: sheet.getMaxRows(),
      sizeOf: heightOf,
    },
    columns: {
      header: view.headerWidth,
      frozen: view.frozenColumns,
      scroll: view.scrollX,
      count: sheet.getMaxColumns(),
      sizeOf: widthOf,
    },
  };
}

export function withMerges(sheet: FWorksheet, range: GridRange): GridRange {
  const core = sheet.getSheet();
  return aroundMerges(range, ({ startRow, startColumn, endRow, endColumn }) =>
    core.getMergedCellRange(startRow, startColumn, endRow, endColumn),
  );
}

export function cellAt(sheet: FWorksheet, row: number, column: number): GridRange {
  return withMerges(sheet, { startRow: row, endRow: row, startColumn: column, endColumn: column });
}

export function chooseRange(sheet: FWorksheet, { startRow, startColumn, endRow, endColumn }: GridRange): void {
  sheet.getRange(startRow, startColumn, endRow - startRow + 1, endColumn - startColumn + 1).activate();
}

export function scrollGrid(api: FUniver, by: Point): void {
  const zoom = activeSheet(api)?.getZoom() || 1;
  if (by.x === 0 && by.y === 0) return;
  void api.executeCommand(SetScrollRelativeCommand.id, { offsetX: by.x / zoom, offsetY: by.y / zoom });
}

export function nextCell(sheet: FWorksheet, from: Place, by: { rows: number; columns: number }): Place | null {
  const core = sheet.getSheet();
  const around = cellAt(sheet, from.row, from.column);
  let row = by.rows > 0 ? around.endRow + 1 : around.startRow;
  let column = by.columns > 0 ? around.endColumn + 1 : around.startColumn;
  while (row < sheet.getMaxRows() && !core.getRowVisible(row)) row += 1;
  while (column < sheet.getMaxColumns() && !core.getColVisible(column)) column += 1;
  if (row >= sheet.getMaxRows() || column >= sheet.getMaxColumns()) return null;
  const next = cellAt(sheet, row, column);
  return { sheetId: from.sheetId, row: next.startRow, column: next.startColumn };
}

export function bringToSight(api: FUniver, host: HTMLElement, place: Place, covered: number): void {
  const grid = gridOf(api, host);
  if (!grid || grid.sheet.getSheetId() !== place.sheetId) return;
  const { sheet, view, zoom } = grid;
  const rect = sheet.getRange(place.row, place.column).getCellRect();
  const across =
    place.column < view.frozenColumns
      ? 0
      : scrollToShow({ start: rect.x - view.scrollX, size: rect.width }, { from: view.frozenRight, to: view.width });
  const down =
    place.row < view.frozenRows
      ? 0
      : scrollToShow(
          { start: rect.y - view.scrollY, size: rect.height },
          { from: view.frozenBottom, to: view.height - covered / zoom },
        );
  scrollGrid(api, { x: across * zoom, y: down * zoom });
}
