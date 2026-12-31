import { useContext, useEffect, useRef, useState } from "react";
import { sheetReference } from "@polen/shared/spreadsheet";
import { useI18n } from "../../lib/i18n.tsx";
import type { GridRange } from "../../screens/work/editable/spreadsheet/sheet-shortcuts.ts";
import type { SheetToolsProps } from "../../screens/work/editable/spreadsheet/sheet-tools.ts";
import { AskPassageContext } from "../item/passage-bar.tsx";
import { feel } from "../touch.ts";
import { AskCellsContext } from "./ask-cells.ts";
import { activeSheet, cellAt, chooseRange, withMerges } from "./grid.ts";
import { rangeBetween, sameRange, type GridSpot } from "./grid-spot.ts";
import { PointedMark } from "./pointed-mark.tsx";
import { SheetStrip } from "./sheet-strip.tsx";
import { SheetTabs } from "./sheet-tabs.tsx";
import { ToolsSheet } from "./tools-sheet.tsx";
import { useCellDraft } from "./use-cell-draft.ts";
import { useChosen, useRevision, useSheetTabs } from "./use-chosen.ts";
import { useGridTouch, useGridZoom } from "./use-grid-touch.ts";
import "./sheets.css";

const firstCell: GridRange = { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 };

export function SheetTools({ engine, host, selection, locked, changedCount, onAskAbout }: SheetToolsProps) {
  const { locale } = useI18n();
  const { api } = engine;
  const strip = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const revision = useRevision(engine);
  const chosen = useChosen(engine, selection, revision, locale);
  const { tabs, active } = useSheetTabs(engine, selection, revision);
  const cell = useCellDraft({ engine, host, strip, locked });
  const zoom = useGridZoom(api, selection);
  const askPassage = useContext(AskPassageContext);
  const asksCells = useContext(AskCellsContext);
  const marking = useRef<{ from: GridSpot; range: GridRange | null; points: boolean } | null>(null);

  useEffect(() => {
    const quiet = () => {
      for (const field of host.current?.querySelectorAll<HTMLElement>("[contenteditable]") ?? [])
        field.inputMode = "none";
    };
    quiet();
    const subscription = api.addEvent(api.Event.LifeCycleChanged, quiet);
    return () => subscription.dispose();
  }, [api, host]);

  const choose = (range: GridRange) => {
    const sheet = activeSheet(api);
    if (!sheet) return;
    cell.keepsFocus(() => chooseRange(sheet, range));
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && host.current?.contains(focused)) focused.blur();
  };
  const chooseLatest = useRef(choose);
  chooseLatest.current = choose;
  useEffect(() => {
    let frame = 0;
    const subscription = api.addEvent(api.Event.ActiveSheetChanged, () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        chooseLatest.current(activeSheet(api)?.getActiveRange()?.getRange() ?? firstCell),
      );
    });
    return () => {
      cancelAnimationFrame(frame);
      subscription.dispose();
    };
  }, [api]);

  const rangeOf = (from: GridSpot, to: GridSpot): GridRange | null => {
    const sheet = activeSheet(api);
    if (!sheet) return null;
    const range = rangeBetween(from, to, { rows: sheet.getMaxRows(), columns: sheet.getMaxColumns() });
    return from.row === null || from.column === null ? range : withMerges(sheet, range);
  };
  const mark = (to: GridSpot) => {
    const current = marking.current;
    const range = current ? rangeOf(current.from, to) : null;
    if (!current || !range || (current.range && sameRange(current.range, range))) return;
    marking.current = { ...current, range };
    if (current.points) cell.refer(range);
    else choose(range);
  };
  useGridTouch({
    api,
    host,
    strip,
    zoom,
    actions: {
      onTap: (spot) => {
        const range = rangeOf(spot, spot);
        if (!range) return;
        if (cell.refer(range)) return feel("pick");
        if (!cell.finish()) return;
        choose(range);
        feel("pick");
      },
      onTwice: ({ row, column }) => {
        const sheet = activeSheet(api);
        if (locked || cell.draft || !sheet || row === null || column === null) return;
        const { startRow, startColumn } = cellAt(sheet, row, column);
        cell.open({ sheetId: sheet.getSheetId(), row: startRow, column: startColumn });
      },
      onHold: (spot) => {
        const points = cell.points();
        marking.current = points || cell.finish() ? { from: spot, range: null, points } : null;
        if (!marking.current) return;
        feel("hold");
        mark(spot);
      },
      onMark: mark,
    },
  });

  const pickTab = (id: string) => {
    const workbook = api.getActiveWorkbook();
    const sheet = workbook?.getSheetBySheetId(id);
    if (!workbook || !sheet) return;
    if (cell.points()) cell.keepsFocus(() => workbook.setActiveSheet(sheet));
    else if (cell.finish()) workbook.setActiveSheet(sheet);
  };
  const ask =
    selection && askPassage
      ? () => askPassage(`${sheetReference(selection.sheetName)}${selection.range}`)
      : selection && asksCells && onAskAbout
        ? () => onAskAbout(selection)
        : null;

  return (
    <>
      {tabs.length > 1 && active ? <SheetTabs tabs={tabs} active={active} onPick={pickTab} /> : null}
      <SheetStrip
        strip={strip}
        cell={cell}
        chosen={chosen}
        locked={locked}
        changedCount={changedCount}
        onTools={() => setOpen(true)}
      />
      {cell.pointed ? <PointedMark api={api} host={host} pointed={cell.pointed} /> : null}
      {open && selection ? (
        <ToolsSheet
          engine={engine}
          selection={selection}
          totals={chosen?.totals ?? null}
          tabs={tabs}
          locked={locked}
          onAsk={ask}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
