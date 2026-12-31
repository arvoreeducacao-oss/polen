import type { FUniver } from "@univerjs/core/facade";
import { parseCell, parseRange } from "@polen/shared/spreadsheet";
import { cellBox, scrolledBy, type CellBox, type GridView } from "./cell-box.ts";
import { parseCellTarget } from "./changed-cells.ts";
import { readScroll } from "./sheet-scroll.ts";

export type PlacedCell = { id: string; box: CellBox };

function gridCanvas(stage: HTMLElement): HTMLCanvasElement | null {
  const canvases = [...stage.querySelectorAll("canvas")].filter((node) => !node.closest('[data-u-comp="formula-bar"]'));
  return canvases.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ?? null;
}

function sumBefore(count: number, sizeOf: (index: number) => number): number {
  let total = 0;
  for (let index = 0; index < count; index += 1) total += sizeOf(index);
  return total;
}

export type Grid = {
  sheet: NonNullable<ReturnType<NonNullable<ReturnType<FUniver["getActiveWorkbook"]>>["getActiveSheet"]>>;
  view: GridView;
  zoom: number;
  shiftX: number;
  shiftY: number;
  widthOf: (column: number) => number;
  heightOf: (row: number) => number;
};

function onStage(box: CellBox, { zoom, shiftX, shiftY }: Grid): CellBox {
  return {
    left: box.left * zoom + shiftX,
    top: box.top * zoom + shiftY,
    width: box.width * zoom,
    height: box.height * zoom,
  };
}

export function gridOf(api: FUniver, stage: HTMLElement): Grid | null {
  const sheet = api.getActiveWorkbook()?.getActiveSheet();
  const canvas = gridCanvas(stage);
  if (!sheet || !canvas) return null;
  const core = sheet.getSheet();
  const config = core.getConfig();
  const widthOf = (column: number) => (core.getColVisible(column) ? core.getColumnWidth(column) : 0);
  const heightOf = (row: number) => (core.getRowVisible(row) ? core.getRowHeight(row) : 0);
  const scroll = readScroll(sheet);
  if (!scroll) return null;
  const zoom = core.getZoomRatio() || 1;
  const frozenRows = sheet.getFrozenRows();
  const frozenColumns = sheet.getFrozenColumns();
  const view: GridView = {
    headerWidth: config.rowHeader.width,
    headerHeight: config.columnHeader.height,
    frozenRight: config.rowHeader.width + sumBefore(frozenColumns, widthOf),
    frozenBottom: config.columnHeader.height + sumBefore(frozenRows, heightOf),
    frozenRows,
    frozenColumns,
    scrollX: scrolledBy(widthOf, scroll.sheetViewStartColumn, scroll.offsetX),
    scrollY: scrolledBy(heightOf, scroll.sheetViewStartRow, scroll.offsetY),
    width: canvas.clientWidth / zoom,
    height: canvas.clientHeight / zoom,
  };
  const stageRect = stage.getBoundingClientRect();
  const canvasRect = canvas.getBoundingClientRect();
  return {
    sheet,
    view,
    zoom,
    shiftX: canvasRect.left - stageRect.left,
    shiftY: canvasRect.top - stageRect.top,
    widthOf,
    heightOf,
  };
}

export function placeCells(api: FUniver, stage: HTMLElement, targets: readonly string[]): PlacedCell[] {
  const grid = gridOf(api, stage);
  if (!grid) return [];
  const { sheet, view } = grid;
  const sheetId = sheet.getSheetId();
  return targets.flatMap((id) => {
    const target = parseCellTarget(id);
    const cell = target && target.sheetId === sheetId ? parseCell(target.address) : null;
    if (!cell) return [];
    const rect = sheet.getRange(cell.row, cell.column).getCellRect();
    const box = cellBox(rect, cell, view);
    return box ? [{ id, box: onStage(box, grid) }] : [];
  });
}

export type RangeTarget = { id: string; sheetId: string; range: string };

export function placeRanges(api: FUniver, stage: HTMLElement, targets: readonly RangeTarget[]): PlacedCell[] {
  const grid = gridOf(api, stage);
  if (!grid) return [];
  const { sheet, view } = grid;
  const sheetId = sheet.getSheetId();
  return targets.flatMap((target) => {
    const range = target.sheetId === sheetId ? parseRange(target.range) : null;
    if (!range) return [];
    const first = sheet.getRange(range.start.row, range.start.column).getCellRect();
    const last = sheet.getRange(range.end.row, range.end.column).getCellRect();
    const rect = {
      x: first.x,
      y: first.y,
      width: last.x + last.width - first.x,
      height: last.y + last.height - first.y,
    };
    const box = cellBox(rect, range.start, view);
    return box ? [{ id: target.id, box: onStage(box, grid) }] : [];
  });
}
