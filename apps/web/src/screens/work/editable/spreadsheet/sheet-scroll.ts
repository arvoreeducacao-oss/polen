import type { FWorksheet } from "@univerjs/sheets/facade";

export type SheetScroll = ReturnType<FWorksheet["getScrollState"]>;

export function readScroll(sheet: FWorksheet): SheetScroll | null {
  try {
    return sheet.getScrollState();
  } catch {
    return null;
  }
}

export function restoreScroll(sheet: FWorksheet, scroll: SheetScroll): void {
  try {
    sheet.scrollToCell(
      scroll.sheetViewStartRow + sheet.getFrozenRows(),
      scroll.sheetViewStartColumn + sheet.getFrozenColumns(),
    );
  } catch {
    return;
  }
}
