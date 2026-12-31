import { CommandType, ICommandService, RedoCommand, type IDisposable, type Univer } from "@univerjs/core";
import type { FUniver } from "@univerjs/core/facade";
import { SheetPasteValueCommand, whenSheetEditorFocused } from "@univerjs/sheets-ui";
import { IShortcutService, KeyCode, MetaKeys } from "@univerjs/ui";

export type GridRange = { startRow: number; endRow: number; startColumn: number; endColumn: number };
export type GridBox = { row: number; column: number; rows: number; columns: number };

export const selectRowsCommandId = "polen.sheet.select-rows";
export const selectColumnsCommandId = "polen.sheet.select-columns";

export function wholeRows(range: GridRange, maxColumns: number): GridBox {
  return { row: range.startRow, column: 0, rows: range.endRow - range.startRow + 1, columns: maxColumns };
}

export function wholeColumns(range: GridRange, maxRows: number): GridBox {
  return { row: 0, column: range.startColumn, rows: maxRows, columns: range.endColumn - range.startColumn + 1 };
}

export function registerSheetShortcuts(univer: Univer, api: FUniver): IDisposable[] {
  const injector = univer.__getInjector();
  const commands = injector.get(ICommandService);
  const shortcuts = injector.get(IShortcutService);
  const select = (pick: (range: GridRange, limits: { rows: number; columns: number }) => GridBox): boolean => {
    const sheet = api.getActiveWorkbook()?.getActiveSheet();
    const active = sheet?.getActiveRange();
    if (!sheet || !active) return false;
    const box = pick(active.getRange(), { rows: sheet.getMaxRows(), columns: sheet.getMaxColumns() });
    sheet.getRange(box.row, box.column, box.rows, box.columns).activate();
    return true;
  };
  return [
    commands.registerCommand({
      id: selectRowsCommandId,
      type: CommandType.OPERATION,
      handler: () => select((range, limits) => wholeRows(range, limits.columns)),
    }),
    commands.registerCommand({
      id: selectColumnsCommandId,
      type: CommandType.OPERATION,
      handler: () => select((range, limits) => wholeColumns(range, limits.rows)),
    }),
    shortcuts.registerShortcut({
      id: selectRowsCommandId,
      binding: KeyCode.SPACE | MetaKeys.SHIFT,
      preconditions: whenSheetEditorFocused,
    }),
    shortcuts.registerShortcut({
      id: selectColumnsCommandId,
      binding: KeyCode.SPACE | MetaKeys.CTRL_COMMAND,
      mac: KeyCode.SPACE | MetaKeys.MAC_CTRL,
      preconditions: whenSheetEditorFocused,
    }),
    shortcuts.registerShortcut({
      id: SheetPasteValueCommand.id,
      binding: KeyCode.V | MetaKeys.CTRL_COMMAND | MetaKeys.SHIFT,
      preconditions: whenSheetEditorFocused,
    }),
    shortcuts.registerShortcut({
      id: RedoCommand.id,
      mac: KeyCode.Y | MetaKeys.CTRL_COMMAND,
      preconditions: whenSheetEditorFocused,
    }),
  ];
}
