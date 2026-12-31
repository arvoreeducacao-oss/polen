import "../../motion/motion.css";
import type { FUniver } from "@univerjs/core/facade";
import { ScrollToCellOperation } from "@univerjs/sheets";
import { useEffect, useState, type RefObject } from "react";
import { parseCell } from "@polen/shared/spreadsheet";
import { Rastro } from "../../../../components/rastro.tsx";
import { useI18n } from "../../../../lib/i18n.tsx";
import type { CellBox } from "./cell-box.ts";
import { parseCellTarget } from "./changed-cells.ts";
import { placeCells } from "./sheet-cell-boxes.ts";
import { rowsFittedMutationId } from "./sheet-row-heights.ts";

const unitId = "polen-workbook";
const rowsBelowCursor = 2;

function revealCell(api: FUniver, focus: string): void {
  const target = parseCellTarget(focus);
  const cell = target ? parseCell(target.address) : null;
  const workbook = api.getActiveWorkbook();
  if (!target || !cell || !workbook) return;
  const sheet = workbook.getSheetBySheetId(target.sheetId);
  if (!sheet) return;
  if (workbook.getActiveSheet().getSheetId() !== target.sheetId) workbook.setActiveSheet(sheet);
  api
    .executeCommand(ScrollToCellOperation.id, {
      unitId,
      range: {
        startRow: cell.row,
        endRow: cell.row + rowsBelowCursor,
        startColumn: cell.column,
        endColumn: cell.column,
      },
    })
    .catch(() => undefined);
}

export function SheetWritingCursor({
  api,
  stage,
  focus,
  revision,
}: {
  api: FUniver | null;
  stage: RefObject<HTMLElement | null>;
  focus: string | null;
  revision: string;
}) {
  const { t } = useI18n();
  const [box, setBox] = useState<CellBox | null>(null);

  useEffect(() => {
    const node = stage.current;
    if (!api || !node || !focus) {
      setBox(null);
      return;
    }
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setBox(placeCells(api, node, [focus])[0]?.box ?? null));
    };
    const reveal = requestAnimationFrame(() => {
      revealCell(api, focus);
      measure();
    });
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
      cancelAnimationFrame(reveal);
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const subscription of subscriptions) subscription.dispose();
    };
  }, [api, stage, focus, revision]);

  if (!focus || !box) return null;
  return (
    <span
      className="sheet-writing-cursor"
      aria-hidden="true"
      style={{ transform: `translate(${box.left}px, ${box.top}px)`, width: box.width, height: box.height }}
    >
      <span className="writing-cursor-label">
        <Rastro size={12} />
        {t("app.name")}
      </span>
    </span>
  );
}
