import { WrapStrategy, type Univer } from "@univerjs/core";
import type { FUniver } from "@univerjs/core/facade";
import { IRenderManagerService } from "@univerjs/engine-render";
import { SetWorksheetRowAutoHeightMutation } from "@univerjs/sheets";
import { SheetSkeletonManagerService } from "@univerjs/sheets-ui";
import { createRowFitter, type RowFitter, type RowsToFit } from "./row-fit.ts";
import { runsOf } from "./sheet-sync.ts";

export const rowsFittedMutationId = SetWorksheetRowAutoHeightMutation.id;

function rowsWithWrappedText(api: FUniver, sheetId: string, rows: RowsToFit): number[] {
  const workbook = api.getActiveWorkbook();
  const core = workbook?.getSheetBySheetId(sheetId)?.getSheet();
  if (!workbook || !core) return [];
  const styles = workbook.getWorkbook().getStyles();
  const cells = core.getCellMatrix().getMatrix();
  const rowData = core.getRowManager().getRowData();
  const wraps = new Map<string, boolean>();
  const isWrapped = (style: unknown): boolean => {
    if (typeof style !== "string") return (style as { tb?: unknown } | null | undefined)?.tb === WrapStrategy.WRAP;
    const known = wraps.get(style);
    if (known !== undefined) return known;
    const wrapped = styles.get(style)?.tb === WrapStrategy.WRAP;
    wraps.set(style, wrapped);
    return wrapped;
  };
  const candidates =
    rows === "all" ? [...new Set([...Object.keys(cells), ...Object.keys(rowData)].map(Number))] : [...new Set(rows)];
  return candidates
    .filter(
      (row) => rowData[row]?.ah !== undefined || Object.values(cells[row] ?? {}).some((cell) => isWrapped(cell?.s)),
    )
    .sort((left, right) => left - right);
}

function drawnSheet(univer: Univer, unitId: string, sheetId: string) {
  return univer
    .__getInjector()
    .get(IRenderManagerService)
    .getRenderUnitById(unitId)
    ?.with(SheetSkeletonManagerService)
    .ensureSkeleton(sheetId);
}

function fitRows(univer: Univer, api: FUniver, unitId: string, sheetId: string, rows: readonly number[]): void {
  const core = api.getActiveWorkbook()?.getSheetBySheetId(sheetId)?.getSheet();
  const skeleton = drawnSheet(univer, unitId, sheetId);
  if (!core || !skeleton) return;
  const endColumn = Math.max(0, core.getColumnCount() - 1);
  const ranges = runsOf(rows).map((run) => ({ startRow: run.start, endRow: run.end, startColumn: 0, endColumn }));
  const rowsAutoHeightInfo = skeleton
    .calculateAutoHeightInRange(ranges)
    .filter(({ row, autoHeight }) => autoHeight && core.getRowHeight(row) !== autoHeight);
  if (rowsAutoHeightInfo.length === 0) return;
  api.syncExecuteCommand(rowsFittedMutationId, { unitId, subUnitId: sheetId, rowsAutoHeightInfo });
}

export function createSheetRowFitter(univer: Univer, api: FUniver, unitId: string): RowFitter {
  return createRowFitter({
    rowsToFit: (sheetId, rows) => rowsWithWrappedText(api, sheetId, rows),
    fit: (sheetId, rows) => fitRows(univer, api, unitId, sheetId, rows),
    shownSheet: () => {
      const sheetId = api.getActiveWorkbook()?.getActiveSheet()?.getSheetId();
      return sheetId && drawnSheet(univer, unitId, sheetId) ? sheetId : null;
    },
  });
}
