import { BooleanNumber, DEFAULT_WORKSHEET_ROW_HEIGHT } from "@univerjs/core";
import type { FUniver } from "@univerjs/core/facade";
import {
  AddWorksheetMergeMutation,
  InsertColMutation,
  InsertRowMutation,
  RemoveColMutation,
  RemoveRowMutation,
  RemoveWorksheetMergeMutation,
  SetColHiddenMutation,
  SetColVisibleMutation,
  SetFrozenMutation,
  SetRowHiddenMutation,
  SetRowVisibleMutation,
  SetWorksheetColWidthMutation,
  SetWorksheetColumnCountMutation,
  SetWorksheetNameMutation,
  SetWorksheetRowCountMutation,
  SetWorksheetRowHeightMutation,
  SetWorksheetRowIsAutoHeightMutation,
} from "@univerjs/sheets";
import type { LineAxis, SheetStep } from "./sheet-sync.ts";

export type LineChange = { type: "insert" | "remove"; axis: LineAxis; sheetId: string; start: number; count: number };

const lineMutations: Record<string, Pick<LineChange, "type" | "axis">> = {
  [InsertRowMutation.id]: { type: "insert", axis: "rows" },
  [RemoveRowMutation.id]: { type: "remove", axis: "rows" },
  [InsertColMutation.id]: { type: "insert", axis: "columns" },
  [RemoveColMutation.id]: { type: "remove", axis: "columns" },
};

export function lineChangeOf(id: string, params: unknown): LineChange | null {
  const kind = lineMutations[id];
  if (!kind || typeof params !== "object" || params === null) return null;
  const { subUnitId, range } = params as { subUnitId?: unknown; range?: Record<string, unknown> };
  if (typeof subUnitId !== "string" || !range) return null;
  const start = kind.axis === "rows" ? range.startRow : range.startColumn;
  const end = kind.axis === "rows" ? range.endRow : range.endColumn;
  if (typeof start !== "number" || typeof end !== "number" || end < start) return null;
  return { ...kind, sheetId: subUnitId, start, count: end - start + 1 };
}

function lineRange(api: FUniver, sheetId: string, axis: LineAxis, start: number, end: number) {
  const sheet = api.getActiveWorkbook()?.getSheetBySheetId(sheetId);
  const rows = sheet?.getMaxRows() ?? end + 1;
  const columns = sheet?.getMaxColumns() ?? end + 1;
  return axis === "rows"
    ? { startRow: start, endRow: end, startColumn: 0, endColumn: Math.max(0, columns - 1) }
    : { startRow: 0, endRow: Math.max(0, rows - 1), startColumn: start, endColumn: end };
}

export function runSheetStep(api: FUniver, unitId: string, step: SheetStep): void {
  const base = { unitId, subUnitId: step.sheetId };
  const run = (id: string, params: object) => api.syncExecuteCommand(id, { ...base, ...params });
  switch (step.type) {
    case "insert":
    case "remove": {
      const range = lineRange(api, step.sheetId, step.axis, step.start, step.end);
      const rows = step.axis === "rows";
      if (step.type === "insert") run(rows ? InsertRowMutation.id : InsertColMutation.id, { range });
      else run(rows ? RemoveRowMutation.id : RemoveColMutation.id, { range });
      return;
    }
    case "size": {
      const ranges = [lineRange(api, step.sheetId, step.axis, step.start, step.end)];
      if (step.axis === "rows") {
        run(SetWorksheetRowHeightMutation.id, { ranges, rowHeight: step.size });
        run(SetWorksheetRowIsAutoHeightMutation.id, { ranges, autoHeightInfo: BooleanNumber.FALSE });
      } else run(SetWorksheetColWidthMutation.id, { ranges, colWidth: step.size });
      return;
    }
    case "fit": {
      const ranges = [lineRange(api, step.sheetId, "rows", step.start, step.end)];
      run(SetWorksheetRowHeightMutation.id, { ranges, rowHeight: DEFAULT_WORKSHEET_ROW_HEIGHT });
      run(SetWorksheetRowIsAutoHeightMutation.id, { ranges, autoHeightInfo: BooleanNumber.TRUE });
      return;
    }
    case "hide":
    case "show": {
      const ranges = [lineRange(api, step.sheetId, step.axis, step.start, step.end)];
      const rows = step.axis === "rows";
      const hide = step.type === "hide";
      const id = rows
        ? hide
          ? SetRowHiddenMutation.id
          : SetRowVisibleMutation.id
        : hide
          ? SetColHiddenMutation.id
          : SetColVisibleMutation.id;
      run(id, { ranges });
      return;
    }
    case "count":
      if (step.axis === "rows") run(SetWorksheetRowCountMutation.id, { rowCount: step.count });
      else run(SetWorksheetColumnCountMutation.id, { columnCount: step.count });
      return;
    case "rename":
      run(SetWorksheetNameMutation.id, { name: step.name, oldName: step.oldName });
      return;
    case "merge":
      run(AddWorksheetMergeMutation.id, { ranges: step.ranges });
      return;
    case "unmerge":
      run(RemoveWorksheetMergeMutation.id, { ranges: step.ranges });
      return;
    case "freeze":
      run(SetFrozenMutation.id, { ...step.freeze });
      return;
  }
}
