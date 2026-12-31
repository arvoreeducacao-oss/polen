import type { FUniver } from "@univerjs/core/facade";
import { ScrollToCellOperation } from "@univerjs/sheets";
import { useEffect, useState, type RefObject } from "react";
import { parseRange } from "@polen/shared/spreadsheet";
import type { CellMark } from "./sheet-comments.ts";
import { placeRanges, type PlacedCell, type RangeTarget } from "./sheet-cell-boxes.ts";
import { rowsFittedMutationId } from "./sheet-row-heights.ts";

const unitId = "polen-workbook";

function revealRange(api: FUniver, sheetId: string, address: string): void {
  const range = parseRange(address);
  const workbook = api.getActiveWorkbook();
  const sheet = workbook?.getSheetBySheetId(sheetId);
  if (!range || !workbook || !sheet) return;
  if (workbook.getActiveSheet().getSheetId() !== sheetId) workbook.setActiveSheet(sheet);
  api
    .executeCommand(ScrollToCellOperation.id, {
      unitId,
      range: {
        startRow: range.start.row,
        endRow: range.end.row,
        startColumn: range.start.column,
        endColumn: range.end.column,
      },
    })
    .catch(() => undefined);
}

export function SheetCommentMarks({
  api,
  stage,
  marks,
  focused,
  focusRequest,
  revision,
}: {
  api: FUniver | null;
  stage: RefObject<HTMLElement | null>;
  marks: readonly CellMark[];
  focused: string | null;
  focusRequest: number;
  revision: string;
}) {
  const [placed, setPlaced] = useState<PlacedCell[]>([]);
  const focusedAnchor = marks.find((mark) => mark.commentId === focused)?.anchor ?? null;
  const focusSheet = focusedAnchor?.sheet ?? null;
  const focusRange = focusedAnchor?.range ?? null;
  const targets: RangeTarget[] = marks.map((mark) => ({
    id: mark.commentId,
    sheetId: mark.anchor.sheet,
    range: mark.anchor.range,
  }));
  const targetsKey = JSON.stringify(targets);

  useEffect(() => {
    const node = stage.current;
    const shown = JSON.parse(targetsKey) as RangeTarget[];
    if (!api || !node || shown.length === 0) {
      setPlaced((current) => (current.length ? [] : current));
      return;
    }
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setPlaced(placeRanges(api, node, shown)));
    };
    measure();
    const subscriptions = [
      api.addEvent(api.Event.Scroll, measure),
      api.addEvent(api.Event.SheetZoomChanged, measure),
      api.addEvent(api.Event.ActiveSheetChanged, measure),
      api.addEvent(api.Event.CommandExecuted, (event) => {
        if (event.id === rowsFittedMutationId) measure();
      }),
    ];
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const subscription of subscriptions) subscription.dispose();
    };
  }, [api, stage, targetsKey, revision]);

  useEffect(() => {
    if (!api || focusSheet === null || focusRange === null) return;
    const reveal = requestAnimationFrame(() => revealRange(api, focusSheet, focusRange));
    return () => cancelAnimationFrame(reveal);
  }, [api, focusSheet, focusRange, focusRequest]);

  if (placed.length === 0) return null;
  return (
    <>
      {placed.map(({ id, box }) => (
        <span
          key={id}
          className={id === focused ? "sheet-comment-mark on" : "sheet-comment-mark"}
          aria-hidden="true"
          style={{ transform: `translate(${box.left}px, ${box.top}px)`, width: box.width, height: box.height }}
        />
      ))}
    </>
  );
}
