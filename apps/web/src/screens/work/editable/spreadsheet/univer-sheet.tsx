import "@univerjs/design/lib/index.css";
import "@univerjs/ui/lib/index.css";
import "@univerjs/docs-ui/lib/index.css";
import "@univerjs/sheets-ui/lib/index.css";
import "@univerjs/sheets-formula-ui/lib/index.css";
import "@univerjs/sheets-numfmt-ui/lib/index.css";
import "@univerjs/engine-formula/facade";
import "@univerjs/ui/facade";
import "@univerjs/docs-ui/facade";
import "@univerjs/sheets/facade";
import "@univerjs/sheets-ui/facade";
import "@univerjs/sheets-formula/facade";
import "@univerjs/sheets-numfmt/facade";
import "./spreadsheet.css";
import { CommandType, DEFAULT_WORKSHEET_COLUMN_WIDTH, IUndoRedoService, Univer } from "@univerjs/core";
import { FUniver } from "@univerjs/core/facade";
import { UniverDocsPlugin } from "@univerjs/docs";
import { UniverDocsUIPlugin } from "@univerjs/docs-ui";
import { UniverFormulaEnginePlugin } from "@univerjs/engine-formula";
import { UniverRenderEnginePlugin } from "@univerjs/engine-render";
import { SetRangeValuesMutation, UniverSheetsPlugin } from "@univerjs/sheets";
import { UniverSheetsFormulaPlugin } from "@univerjs/sheets-formula";
import { UniverSheetsFormulaUIPlugin } from "@univerjs/sheets-formula-ui";
import { UniverSheetsNumfmtPlugin } from "@univerjs/sheets-numfmt";
import { UniverSheetsNumfmtUIPlugin } from "@univerjs/sheets-numfmt-ui";
import { UniverSheetsUIPlugin } from "@univerjs/sheets-ui";
import { UniverUIPlugin } from "@univerjs/ui";
import { WarningCircleIcon } from "../../../../components/icons.tsx";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { maxDriveCellLabelChars, maxEditableArtifactBytes } from "@polen/shared";
import type * as Y from "yjs";
import {
  insertShownLines,
  liveCellEdits,
  liveRoomContentName,
  liveRoomMetaName,
  liveRoomSnapshot,
  liveSheetLines,
  readLiveCells,
  removeShownLines,
  writeLiveCells,
  writeLiveRoomChange,
  type LiveCellChange,
  type LiveCellEdits,
  type LiveRoomSnapshot,
} from "@polen/shared/live-room";
import {
  Workbook,
  cellAddress,
  cellFromUniver,
  parseRange,
  rangeAddress,
  serializeWorkbook,
  sheetReference,
  workbookFromUniver,
  workbookToUniver,
  type UniverCell,
  type UniverWorkbook,
} from "@polen/shared/spreadsheet";
import { Rastro } from "../../../../components/rastro.tsx";
import { useI18n } from "../../../../lib/i18n.tsx";
import { SheetGridGhost } from "../../motion/artifact-skeleton.tsx";
import type { EditableEditorProps } from "../kind-view.tsx";
import { rememberActiveSheet } from "./active-sheet.ts";
import { cellChangesPatch, cellPatches, type CellMatrix, type SheetCellPatch } from "./cell-patch.ts";
import { openWorkbook } from "./open-workbook.ts";
import { SheetChangeOverlay } from "./sheet-change-overlay.tsx";
import { useSheetDrawn } from "./sheet-drawn.ts";
import { lineChangeOf, runSheetStep } from "./sheet-steps.ts";
import { SheetCommentMarks } from "./sheet-comment-marks.tsx";
import { useSheetComments } from "./sheet-comments.ts";
import { layoutSteps, lineSteps } from "./sheet-sync.ts";
import { SheetContextMenu } from "./sheet-context-menu.tsx";
import { createSheetRowFitter, rowsFittedMutationId } from "./sheet-row-heights.ts";
import type { RowFitter } from "./row-fit.ts";
import { copyCellsOnWholePixels, followScreenResolution } from "./sheet-pixels.ts";
import { SheetPeople } from "./sheet-people.tsx";
import { presenceCellAt, presenceCellField, sheetPeople, type SheetPerson } from "./sheet-presence.ts";
import { columnEdgeAt, sheetScrollX } from "./column-edge.ts";
import { registerSheetShortcuts, type GridRange } from "./sheet-shortcuts.ts";
import { polenSheetTheme } from "./sheet-theme.ts";
import { readScroll, restoreScroll } from "./sheet-scroll.ts";
import { SheetToolbar, type SpreadsheetSelection } from "./sheet-toolbar.tsx";
import { SheetToolsContext } from "./sheet-tools.ts";
import { SheetWriteGlow, useWriteGlows } from "./sheet-write-glow.tsx";
import { SheetWritingCursor } from "./sheet-writing-cursor.tsx";
import { loadUniverLocale, type UniverLocale } from "./univer-locale.ts";

const unitId = "polen-workbook";
const ignoredMutationPrefixes = ["doc.", "formula.", "sheet.mutation.set-formula-calculation", rowsFittedMutationId];
const selectionOperationId = "sheet.operation.set-selections";
const autoWidthCommandId = "sheet.command.set-col-auto-width";

function applyCellPatch(api: FUniver, patch: SheetCellPatch): void {
  const send = (cellValue: CellMatrix) =>
    api.syncExecuteCommand(SetRangeValuesMutation.id, { unitId, subUnitId: patch.sheetId, cellValue });
  if (Object.keys(patch.cleared).length > 0) send(patch.cleared);
  if (Object.keys(patch.written).length > 0) send(structuredClone(patch.written));
}

function patchedRows(patch: SheetCellPatch): number[] {
  return [...Object.keys(patch.cleared), ...Object.keys(patch.written)].map(Number);
}

function fitColumnOnBorder(api: FUniver, event: MouseEvent): boolean {
  const target = event.target;
  if (!(target instanceof HTMLCanvasElement) || target.closest('[data-u-comp="formula-bar"]')) return false;
  const sheet = api.getActiveWorkbook()?.getActiveSheet();
  if (!sheet) return false;
  const core = sheet.getSheet();
  const config = core.getConfig();
  const zoom = core.getZoomRatio() || 1;
  const box = target.getBoundingClientRect();
  const x = (event.clientX - box.left) / zoom;
  const y = (event.clientY - box.top) / zoom;
  if (y > config.columnHeader.height) return false;
  const widthOf = (column: number) => core.getColumnWidth(column);
  const scroll = sheet.getScrollState();
  const column = columnEdgeAt(x, {
    headerWidth: config.rowHeader.width,
    frozenColumns: core.getFreeze().xSplit,
    scrollX: sheetScrollX(widthOf, scroll.sheetViewStartColumn, scroll.offsetX),
    columnCount: core.getMaxColumns(),
    widthOf,
  });
  if (column === null) return false;
  void api.executeCommand(autoWidthCommandId, {
    unitId,
    subUnitId: sheet.getSheetId(),
    ranges: [{ startRow: 0, endRow: core.getMaxRows() - 1, startColumn: column, endColumn: column }],
  });
  return true;
}

type Engine = { univer: Univer; api: FUniver; localeType: string; rowFitter: RowFitter };

const roomBatchMs = 40;

const sheetDefaults = { columnWidth: DEFAULT_WORKSHEET_COLUMN_WIDTH };

function univerOptions(localeType: string) {
  return { id: unitId, name: unitId, locale: localeType, appVersion: "1.4.0" };
}

function editorWorkbook(api: FUniver): Workbook | null {
  const workbook = api.getActiveWorkbook();
  if (!workbook) return null;
  const converted = workbookFromUniver(workbook.save() as unknown as UniverWorkbook, {
    resolveFormula: (sheetId, row, column) =>
      workbook.getSheetBySheetId(sheetId)?.getRange(row, column).getFormula() || null,
  });
  return converted.ok ? converted.workbook : null;
}

function editorSnapshot(api: FUniver, localeType: string): UniverWorkbook | null {
  const content = editorWorkbook(api);
  const workbook = api.getActiveWorkbook();
  if (!content || !workbook) return null;
  const snapshot = workbookToUniver(content, univerOptions(localeType));
  for (const sheetId of snapshot.sheetOrder) {
    const sheet = workbook.getSheetBySheetId(sheetId);
    const shown = snapshot.sheets[sheetId];
    if (!sheet || !shown) continue;
    shown.rowCount = sheet.getMaxRows();
    shown.columnCount = sheet.getMaxColumns();
  }
  return snapshot;
}

function writtenCells(api: FUniver, params: unknown): { sheetId: string; changes: LiveCellChange[] } | null {
  const { subUnitId: sheetId, cellValue } = (params ?? {}) as { subUnitId?: unknown; cellValue?: unknown };
  const workbook = api.getActiveWorkbook();
  const sheet = typeof sheetId === "string" ? workbook?.getSheetBySheetId(sheetId) : null;
  if (!workbook || !sheet || typeof sheetId !== "string" || typeof cellValue !== "object" || cellValue === null) {
    return null;
  }
  const core = sheet.getSheet();
  const styles = workbook.getWorkbook().getStyles();
  const resolveFormula = (id: string, row: number, column: number) =>
    workbook.getSheetBySheetId(id)?.getRange(row, column).getFormula() || null;
  const changes: LiveCellChange[] = [];
  for (const [rowKey, columns] of Object.entries(cellValue)) {
    if (typeof columns !== "object" || columns === null) return null;
    for (const columnKey of Object.keys(columns)) {
      const row = Number(rowKey);
      const column = Number(columnKey);
      if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0) return null;
      const raw = core.getCellRaw(row, column) as unknown as UniverCell | null | undefined;
      const styleId = typeof raw?.s === "string" ? raw.s : null;
      const style = styleId ? styles.get(styleId) : null;
      const cellStyles = (styleId && style ? { [styleId]: style } : {}) as unknown as UniverWorkbook["styles"];
      const cell = raw ? cellFromUniver(raw, { sheetId, row, column }, cellStyles, resolveFormula) : null;
      changes.push({ address: cellAddress({ row, column }), cell });
    }
  }
  return changes.length > 0 ? { sheetId, changes } : null;
}

function syncInPlaceOrNull(
  engine: Engine,
  next: UniverWorkbook,
  lines: { shown: LiveRoomSnapshot; next: LiveRoomSnapshot } | null,
): SheetCellPatch[] | null {
  try {
    return syncInPlace(engine, next, lines);
  } catch {
    return null;
  }
}

function refreshShownSelection(api: FUniver): void {
  const workbook = api.getActiveWorkbook();
  const sheet = workbook?.getActiveSheet();
  const range = sheet?.getActiveRange();
  if (!workbook || !sheet || !range || workbook.isCellEditing()) return;
  sheet.setActiveRange(range);
}

function syncInPlace(
  { univer, api, localeType, rowFitter }: Engine,
  next: UniverWorkbook,
  lines: { shown: LiveRoomSnapshot; next: LiveRoomSnapshot } | null,
): SheetCellPatch[] | null {
  const steps = lines ? lineSteps(liveSheetLines(lines.shown), liveSheetLines(lines.next)) : [];
  if (!steps) return null;
  for (const step of steps) runSheetStep(api, unitId, step);
  const current = editorSnapshot(api, localeType);
  if (!current) return null;
  const layout = layoutSteps(current, next, sheetDefaults);
  const patches = cellPatches(current, next);
  if (!layout || !patches) return null;
  for (const step of layout) runSheetStep(api, unitId, step);
  for (const patch of patches) applyCellPatch(api, patch);
  for (const sheetId of new Set([...steps, ...layout].map((step) => step.sheetId))) rowFitter.changed(sheetId, "all");
  for (const patch of patches) rowFitter.changed(patch.sheetId, patchedRows(patch));
  if (steps.length + layout.length + patches.length > 0) {
    univer.__getInjector().get(IUndoRedoService).clearUndoRedo(unitId);
    refreshShownSelection(api);
  }
  return patches;
}

function createUniver(container: HTMLElement, locale: UniverLocale, dark: boolean, bars: boolean): Engine {
  copyCellsOnWholePixels();
  const univer = new Univer({
    locale: locale.type,
    locales: { [locale.type]: locale.pack },
    theme: polenSheetTheme,
    darkMode: dark,
  });
  univer.registerPlugin(UniverRenderEnginePlugin);
  univer.registerPlugin(UniverFormulaEnginePlugin);
  univer.registerPlugin(UniverUIPlugin, { container, header: bars, toolbar: false, footer: bars, contextMenu: false });
  univer.registerPlugin(UniverDocsPlugin);
  univer.registerPlugin(UniverDocsUIPlugin);
  univer.registerPlugin(UniverSheetsPlugin);
  univer.registerPlugin(UniverSheetsUIPlugin, {
    formulaBar: bars,
    footer: bars ? { sheetBar: true, statisticBar: true, menus: true, zoomSlider: false } : false,
  });
  univer.registerPlugin(UniverSheetsFormulaPlugin);
  univer.registerPlugin(UniverSheetsFormulaUIPlugin);
  univer.registerPlugin(UniverSheetsNumfmtPlugin);
  univer.registerPlugin(UniverSheetsNumfmtUIPlugin);
  const api = FUniver.newAPI(univer);
  registerSheetShortcuts(univer, api);
  return { univer, api, localeType: locale.type, rowFitter: createSheetRowFitter(univer, api, unitId) };
}

type SheetHandle = { getSheetId(): string; getSheetName(): string };

function toSelection(sheet: SheetHandle, range: GridRange | undefined): SpreadsheetSelection {
  return {
    sheetId: sheet.getSheetId(),
    sheetName: sheet.getSheetName(),
    range: range
      ? rangeAddress({
          start: { row: range.startRow, column: range.startColumn },
          end: { row: range.endRow, column: range.endColumn },
        })
      : "A1",
  };
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="center-state" role="alert">
      <div className="box">
        <WarningCircleIcon size={22} className="muted" />
        <div style={{ fontWeight: 500 }}>{t("sheets.loadFailed")}</div>
        <p className="sub2">{t("sheets.loadFailedHelp")}</p>
        <button className="btn sm" onClick={onRetry}>
          {t("sheets.retry")}
        </button>
      </div>
    </div>
  );
}

export default function UniverSheet({
  artifactId,
  version,
  content,
  readOnly,
  opening = false,
  theme,
  onChange,
  onAskPolen,
  changed = null,
  writing = null,
  room = null,
}: EditableEditorProps<Workbook>) {
  const { t, locale } = useI18n();
  const Tools = useContext(SheetToolsContext);
  const bars = Tools === null;
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [localePack, setLocalePack] = useState<UniverLocale | null>(null);
  const [localeFailed, setLocaleFailed] = useState(false);
  const [localeAttempt, setLocaleAttempt] = useState(0);
  const [engine, setEngine] = useState<Engine | null>(null);
  const drawn = useSheetDrawn(engine?.api ?? null);
  const [tooLarge, setTooLarge] = useState(false);
  const [selection, setSelection] = useState<SpreadsheetSelection | null>(null);
  const [picked, setPicked] = useState<SpreadsheetSelection | null>(null);
  const comments = useSheetComments();
  const onCommentTarget = comments?.onTarget;
  const onCommentSheets = comments?.onSheets;
  const canComment = comments?.canComment ?? false;
  const reportedSheets = useRef<string | null>(null);
  const personActed = useRef(false);
  const serialized = useMemo(() => serializeWorkbook(content), [content]);
  const shownContent = useRef<string | null>(null);
  const [glows, addGlows] = useWriteGlows();
  const roomDoc = room?.doc ?? null;
  const roomWritable = room?.canWrite ?? false;
  const roomAwareness = room?.awareness ?? null;
  const roomPersonId = room?.user.personId ?? null;
  const [roomPeople, setRoomPeople] = useState<SheetPerson[]>([]);
  const publishedCell = useRef<string | null>(null);
  const shownRoom = useRef<LiveRoomSnapshot | null>(null);
  const roomOrigin = useRef({});
  const wholeRoomPending = useRef(true);
  const applyRoomCells = useRef<(edits: LiveCellEdits) => boolean>(() => false);
  const [roomTick, setRoomTick] = useState(0);
  const [roomShown, setRoomShown] = useState(false);
  const viewOnly = readOnly || (roomDoc !== null && !roomWritable);
  const locked = viewOnly || (roomDoc !== null && !roomShown);
  const flushScheduled = useRef(false);
  const flushPending = useRef<() => void>(() => undefined);
  const loading = useRef(false);
  const live = writing !== null;
  const onLinesMoved = comments?.onLinesMoved;
  const callbacks = useRef({ onChange, artifactId, live, roomDoc, roomWritable, onLinesMoved });
  const initialTheme = useRef(theme);

  useEffect(() => {
    callbacks.current = { onChange, artifactId, live, roomDoc, roomWritable, onLinesMoved };
  }, [onChange, artifactId, live, roomDoc, roomWritable, onLinesMoved]);

  useEffect(() => {
    shownRoom.current = null;
    setRoomShown(false);
    wholeRoomPending.current = true;
    if (!roomDoc) return;
    const roomContent = roomDoc.getMap(liveRoomContentName);
    const roomMeta = roomDoc.getMap(liveRoomMetaName);
    let pending: ReturnType<typeof setTimeout> | null = null;
    let edits: LiveCellEdits | null = new Map();
    const deliver = () => {
      pending = null;
      const collected = edits;
      edits = new Map();
      if (collected && applyRoomCells.current(collected)) return;
      wholeRoomPending.current = true;
      setRoomTick((tick) => tick + 1);
    };
    const later = () => {
      if (pending === null) pending = setTimeout(deliver, roomBatchMs);
    };
    const onContent = (events: Y.YEvent<Y.AbstractType<unknown>>[], transaction: Y.Transaction) => {
      if (transaction.origin === roomOrigin.current) return;
      const cells = edits ? liveCellEdits(events) : null;
      if (!cells || !edits) edits = null;
      else {
        for (const [sheetId, keys] of cells) {
          const known = edits.get(sheetId);
          if (known) for (const key of keys) known.add(key);
          else edits.set(sheetId, keys);
        }
      }
      later();
    };
    const onMeta = (_event: Y.YMapEvent<unknown>, transaction: Y.Transaction) => {
      if (transaction.origin === roomOrigin.current) return;
      edits = null;
      later();
    };
    roomContent.observeDeep(onContent);
    roomMeta.observe(onMeta);
    setRoomTick((tick) => tick + 1);
    return () => {
      roomContent.unobserveDeep(onContent);
      roomMeta.unobserve(onMeta);
      if (pending !== null) clearTimeout(pending);
    };
  }, [roomDoc]);

  useEffect(() => {
    applyRoomCells.current = (edits) => {
      const shown = shownRoom.current;
      const workbook = engine?.api.getActiveWorkbook();
      if (!engine || !roomDoc || !shown || !workbook || wholeRoomPending.current) return false;
      if ([...edits.keys()].some((sheetId) => !workbook.getSheetBySheetId(sheetId))) return false;
      const read = readLiveCells(roomDoc, shown, edits);
      if (!read) return false;
      const patches = read.flatMap(({ sheetId, changes }) => cellChangesPatch(sheetId, changes) ?? []);
      if (patches.length === 0) return true;
      loading.current = true;
      try {
        for (const patch of patches) applyCellPatch(engine.api, patch);
        for (const patch of patches) engine.rowFitter.changed(patch.sheetId, patchedRows(patch));
        engine.univer.__getInjector().get(IUndoRedoService).clearUndoRedo(unitId);
        refreshShownSelection(engine.api);
      } catch {
        return false;
      } finally {
        loading.current = false;
      }
      shownContent.current = null;
      addGlows(patches.flatMap((patch) => patch.targets));
      return true;
    };
    return () => {
      applyRoomCells.current = () => false;
    };
  }, [engine, roomDoc, addGlows]);

  useEffect(() => {
    let cancelled = false;
    setLocaleFailed(false);
    loadUniverLocale(locale).then(
      (pack) => {
        if (!cancelled) setLocalePack(pack);
      },
      () => {
        if (!cancelled) setLocaleFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [locale, localeAttempt]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !localePack) return;
    const created = createUniver(host, localePack, initialTheme.current === "dark", bars);
    setEngine(created);
    return () => {
      setEngine(null);
      shownContent.current = null;
      shownRoom.current = null;
      setRoomShown(false);
      created.rowFitter.dispose();
      queueMicrotask(() => created.univer.dispose());
    };
  }, [localePack, bars]);

  useEffect(() => (engine ? followScreenResolution(engine.univer) : undefined), [engine]);

  useEffect(() => {
    engine?.api.toggleDarkMode(theme === "dark");
  }, [engine, theme]);

  useEffect(() => {
    const host = hostRef.current;
    if (!engine || !host || locked) return;
    const onDoubleClick = (event: MouseEvent) => {
      if (fitColumnOnBorder(engine.api, event)) event.stopPropagation();
    };
    host.addEventListener("dblclick", onDoubleClick, true);
    return () => host.removeEventListener("dblclick", onDoubleClick, true);
  }, [engine, locked]);

  useEffect(() => {
    if (!engine) return;
    const { api, rowFitter } = engine;
    const flush = () => {
      flushScheduled.current = false;
      const converted = editorWorkbook(api);
      if (!converted) return;
      const next = serializeWorkbook(converted);
      if (next === shownContent.current) return;
      shownContent.current = next;
      setTooLarge(new TextEncoder().encode(next).byteLength > maxEditableArtifactBytes);
      const { roomDoc: doc, roomWritable: writable } = callbacks.current;
      if (doc) {
        if (writable && shownRoom.current) {
          shownRoom.current =
            writeLiveRoomChange(doc, shownRoom.current, converted, roomOrigin.current) ?? shownRoom.current;
          setRoomTick((tick) => tick + 1);
        }
        return;
      }
      callbacks.current.onChange(converted);
    };
    flushPending.current = () => {
      if (flushScheduled.current) flush();
    };
    const schedule = () => {
      if (flushScheduled.current) return;
      flushScheduled.current = true;
      queueMicrotask(() => {
        if (flushScheduled.current) flush();
      });
    };
    const subscriptions = [
      api.addEvent(api.Event.CommandExecuted, (event) => {
        if (loading.current || event.type !== CommandType.MUTATION || event.options?.onlyLocal) return;
        if (ignoredMutationPrefixes.some((prefix) => event.id.startsWith(prefix))) return;
        const { roomDoc: doc, roomWritable: writable } = callbacks.current;
        if (doc && writable && shownRoom.current && event.id === SetRangeValuesMutation.id) {
          const written = writtenCells(api, event.params);
          if (written && writeLiveCells(doc, shownRoom.current, written.sheetId, written.changes, roomOrigin.current)) {
            shownContent.current = null;
            return;
          }
        }
        const moved = lineChangeOf(event.id, event.params);
        if (moved) {
          callbacks.current.onLinesMoved?.({
            sheet: moved.sheetId,
            axis: moved.axis,
            type: moved.type === "remove" ? "delete" : "insert",
            start: moved.start,
            count: moved.count,
          });
        }
        const line = doc && writable && shownRoom.current ? moved : null;
        if (doc && line && shownRoom.current) {
          const change = line.type === "insert" ? insertShownLines : removeShownLines;
          shownRoom.current = change(
            doc,
            shownRoom.current,
            line.sheetId,
            line.axis,
            line.start,
            line.count,
            roomOrigin.current,
          );
        }
        schedule();
      }),
      api.addEvent(api.Event.ActiveSheetChanged, (event) => {
        rememberActiveSheet(callbacks.current.artifactId, event.activeSheet.getSheetId());
        rowFitter.sheetShown();
      }),
      api.addEvent(api.Event.LifeCycleChanged, () => rowFitter.sheetShown()),
      api.addEvent(api.Event.SelectionChanged, (event) => {
        const range = event.selections[0];
        if (range) {
          setSelection(toSelection(event.worksheet, range));
          if (personActed.current) setPicked(toSelection(event.worksheet, range));
        }
      }),
      api.addEvent(api.Event.CommandExecuted, (event) => {
        if (event.id !== selectionOperationId) return;
        const sheet = api.getActiveWorkbook()?.getActiveSheet();
        const range = sheet?.getActiveRange()?.getRange();
        if (sheet && range) {
          setSelection(toSelection(sheet, range));
          if (personActed.current) setPicked(toSelection(sheet, range));
        }
      }),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.dispose();
      flushPending.current();
      flushPending.current = () => undefined;
    };
  }, [engine]);

  useEffect(() => {
    if (!engine) return;
    let target: { workbook: Workbook; serialized: string; room: LiveRoomSnapshot | null };
    if (roomDoc) {
      const latest = liveRoomSnapshot(roomDoc);
      const parsed = latest?.kind === "spreadsheet" ? Workbook.safeParse(latest.content) : null;
      if (!latest || !parsed?.success) return;
      wholeRoomPending.current = false;
      target = { workbook: parsed.data, serialized: serializeWorkbook(parsed.data), room: latest };
    } else {
      target = { workbook: content, serialized, room: null };
    }
    if (target.serialized === shownContent.current) {
      if (target.room) {
        shownRoom.current = target.room;
        setRoomShown(true);
      }
      return;
    }
    const { univer, api, localeType } = engine;
    const snapshot = workbookToUniver(target.workbook, univerOptions(localeType));
    const lines = target.room && shownRoom.current ? { shown: shownRoom.current, next: target.room } : null;
    loading.current = true;
    try {
      const patches = api.getActiveWorkbook() ? syncInPlaceOrNull(engine, snapshot, lines) : null;
      if (patches) {
        if (callbacks.current.live || target.room) addGlows(patches.flatMap((patch) => patch.targets));
        shownContent.current = target.serialized;
        shownRoom.current = target.room;
        if (target.room) setRoomShown(true);
        setTooLarge(false);
        return;
      }
      const shownSheet = api.getActiveWorkbook()?.getActiveSheet();
      const activeSheetId = shownSheet?.getSheetId();
      const scroll = shownSheet ? readScroll(shownSheet) : null;
      if (api.getActiveWorkbook()) api.disposeUnit(unitId);
      openWorkbook(univer, snapshot, localeType);
      const workbook = api.getActiveWorkbook();
      const keepSheet = activeSheetId ? workbook?.getSheetBySheetId(activeSheetId) : null;
      if (keepSheet) {
        workbook?.setActiveSheet(keepSheet);
        if (scroll) restoreScroll(keepSheet, scroll);
      }
      engine.rowFitter.restart();
      const activeSheet = workbook?.getActiveSheet();
      if (activeSheet) rememberActiveSheet(artifactId, activeSheet.getSheetId());
      setSelection(activeSheet ? toSelection(activeSheet, workbook?.getActiveRange()?.getRange()) : null);
      shownContent.current = target.serialized;
      shownRoom.current = target.room;
      if (target.room) setRoomShown(true);
      setTooLarge(false);
    } finally {
      loading.current = false;
    }
  }, [engine, content, serialized, roomDoc, roomTick, artifactId, addGlows]);

  useEffect(() => {
    if (!roomAwareness || !roomDoc || roomPersonId === null) {
      setRoomPeople([]);
      return;
    }
    const refresh = () =>
      setRoomPeople(
        sheetPeople(
          roomAwareness.getStates(),
          { clientId: roomDoc.clientID, personId: roomPersonId },
          shownRoom.current ? liveSheetLines(shownRoom.current) : null,
        ),
      );
    refresh();
    roomAwareness.on("change", refresh);
    return () => roomAwareness.off("change", refresh);
  }, [roomAwareness, roomDoc, roomPersonId, roomTick, roomShown]);

  useEffect(() => {
    if (!roomAwareness) return;
    const sheet = locked ? null : engine?.api.getActiveWorkbook()?.getActiveSheet();
    const range = sheet?.getActiveRange()?.getRange();
    const lines = shownRoom.current ? liveSheetLines(shownRoom.current) : null;
    const cell = sheet && range ? presenceCellAt(sheet.getSheetId(), range.startRow, range.startColumn, lines) : null;
    const published = JSON.stringify(cell);
    if (published === publishedCell.current) return;
    publishedCell.current = published;
    roomAwareness.setLocalStateField(presenceCellField, cell);
  }, [roomAwareness, engine, selection, locked, roomTick, roomShown]);

  useEffect(() => {
    if (!roomAwareness) return;
    return () => {
      publishedCell.current = null;
      roomAwareness.setLocalStateField(presenceCellField, null);
    };
  }, [roomAwareness]);

  useEffect(() => {
    if (!engine) return;
    if (locked) flushPending.current();
    engine.api.getActiveWorkbook()?.setEditable(!locked);
  }, [engine, locked, serialized, roomTick]);

  useEffect(() => {
    if (!onCommentSheets || !engine) return;
    const report = () => {
      const workbook = engine.api.getActiveWorkbook();
      if (!workbook) return;
      const sheets = new Map(workbook.getSheets().map((sheet) => [sheet.getSheetId(), sheet.getSheetName()]));
      const signature = JSON.stringify([...sheets]);
      if (signature === reportedSheets.current) return;
      reportedSheets.current = signature;
      onCommentSheets(sheets);
    };
    report();
    const subscription = engine.api.addEvent(engine.api.Event.CommandExecuted, report);
    return () => subscription.dispose();
  }, [onCommentSheets, engine]);

  useEffect(() => {
    if (!onCommentTarget) return;
    const sheet = canComment && picked ? engine?.api.getActiveWorkbook()?.getSheetBySheetId(picked.sheetId) : null;
    const range = picked ? parseRange(picked.range) : null;
    if (!picked || !sheet || !range) {
      onCommentTarget(null);
      return;
    }
    const text = (row: number, column: number) =>
      String(sheet.getRange(row, column).getDisplayValue() ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, maxDriveCellLabelChars);
    const oneColumn = range.start.column === range.end.column;
    onCommentTarget({
      sheet: picked.sheetId,
      sheetName: picked.sheetName,
      range: picked.range,
      header: oneColumn && range.start.row > 0 ? text(0, range.start.column) : "",
      quote: text(range.start.row, range.start.column),
    });
  }, [onCommentTarget, canComment, picked, engine, serialized]);

  useEffect(() => () => onCommentTarget?.(null), [onCommentTarget]);

  const askPolen = (picked: SpreadsheetSelection) =>
    onAskPolen?.({
      artifactId,
      version,
      targets: [`${sheetReference(picked.sheetName)}${picked.range}`],
      label: `${picked.sheetName}!${picked.range}`,
    });

  if (localeFailed) return <LoadFailed onRetry={() => setLocaleAttempt((value) => value + 1)} />;

  return (
    <div
      className={viewOnly ? "sheet-editor read-only" : "sheet-editor"}
      onPointerDownCapture={() => {
        personActed.current = true;
      }}
      onKeyDownCapture={() => {
        personActed.current = true;
      }}
    >
      {Tools ? (
        engine ? (
          <Tools
            engine={engine}
            host={hostRef}
            selection={selection}
            locked={locked}
            changedCount={changed?.targets.length ?? null}
            onAskAbout={onAskPolen && !live ? askPolen : null}
          />
        ) : null
      ) : viewOnly && !live && !opening ? null : (
        <SheetToolbar
          api={locked ? null : (engine?.api ?? null)}
          selection={locked ? null : selection}
          onAskAbout={askPolen}
          locale={locale}
          changedCount={changed?.targets.length ?? null}
        />
      )}
      {tooLarge ? (
        <div className="sheet-notice" role="status">
          {t("sheets.tooLarge")}
        </div>
      ) : null}
      <div className="sheet-stage" ref={stageRef}>
        <div className="sheet-host" ref={hostRef} />
        {drawn ? null : (
          <div className="sheet-drawing" aria-hidden="true">
            <SheetGridGhost formula={bars} />
          </div>
        )}
        <SheetChangeOverlay api={engine?.api ?? null} stage={stageRef} changed={changed} />
        {comments ? (
          <SheetCommentMarks
            api={engine?.api ?? null}
            stage={stageRef}
            marks={comments.marks}
            focused={comments.focused}
            focusRequest={comments.focusRequest}
            revision={`${serialized}:${roomTick}`}
          />
        ) : null}
        <SheetWriteGlow api={engine?.api ?? null} stage={stageRef} glows={glows} />
        <SheetPeople
          api={engine?.api ?? null}
          stage={stageRef}
          people={roomPeople}
          revision={`${serialized}:${roomTick}`}
        />
        <SheetWritingCursor
          api={engine?.api ?? null}
          stage={stageRef}
          focus={writing?.focus ?? null}
          revision={serialized}
        />
      </div>
      {bars ? <SheetContextMenu api={engine?.api ?? null} host={hostRef} readOnly={locked} /> : null}
      {live ? (
        <span className="sheet-writing-status" role="status">
          <Rastro size={15} />
          {t("work.panel.writing")}
        </span>
      ) : null}
    </div>
  );
}
