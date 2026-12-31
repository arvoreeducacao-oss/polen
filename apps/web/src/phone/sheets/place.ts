import { rangeAddress } from "@polen/shared/spreadsheet";
import type { GridRange } from "../../screens/work/editable/spreadsheet/sheet-shortcuts.ts";
import type { LineChange } from "../../screens/work/editable/spreadsheet/sheet-steps.ts";

export type Place = { sheetId: string; row: number; column: number };

export function movedPlace(place: Place, change: LineChange): Place | null {
  if (change.sheetId !== place.sheetId) return place;
  const line = change.axis === "rows" ? "row" : "column";
  const at = place[line];
  if (at < change.start) return place;
  if (change.type === "insert") return { ...place, [line]: at + change.count };
  return at < change.start + change.count ? null : { ...place, [line]: at - change.count };
}

export function addressOf(range: GridRange): string {
  return rangeAddress({
    start: { row: range.startRow, column: range.startColumn },
    end: { row: range.endRow, column: range.endColumn },
  });
}
