import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { MessageKey } from "@polen/shared/i18n";
import { sheetReference } from "@polen/shared/spreadsheet";
import { useI18n } from "../../lib/i18n.tsx";
import { lineChangeOf } from "../../screens/work/editable/spreadsheet/sheet-steps.ts";
import type { GridRange } from "../../screens/work/editable/spreadsheet/sheet-shortcuts.ts";
import type { SheetEngine } from "../../screens/work/editable/spreadsheet/sheet-tools.ts";
import { useBackCloses } from "../back-guard.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { holdWriting } from "../writing.ts";
import { readEntry, writeEntry, type Entry } from "./cell-entry.ts";
import { pointsAtCells, withReference, type Keyboard, type Reference } from "./cell-text.ts";
import { activeSheet, bringToSight, cellAt, chooseRange, nextCell } from "./grid.ts";
import { addressOf, movedPlace, type Place } from "./place.ts";

export type Draft = { place: Place; before: string; text: string; keyboard: Keyboard };
export type Pointed = { sheetId: string; range: string };

export function useCellDraft({
  engine,
  host,
  strip,
  locked,
}: {
  engine: SheetEngine;
  host: RefObject<HTMLDivElement | null>;
  strip: RefObject<HTMLDivElement | null>;
  locked: boolean;
}) {
  const { t } = useI18n();
  const { api } = engine;
  const field = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const live = useRef<Draft | null>(null);
  const last = useRef<Reference | null>(null);
  const holding = useRef(false);
  const selects = useRef(false);

  const show = useCallback((next: Draft | null) => {
    live.current = next;
    setDraft(next);
  }, []);
  const hold = (run: () => void) => {
    holding.current = true;
    try {
      run();
    } finally {
      holding.current = false;
    }
  };
  const tell = useCallback(
    (key: MessageKey) => {
      feel("wrong");
      showToast({ text: t(key) });
    },
    [t],
  );
  const forget = () => {
    last.current = null;
    setPointed(null);
  };

  const begin = (place: Place, entry: Entry) => {
    forget();
    show({ place, before: entry.text, text: entry.text, keyboard: entry.keyboard });
  };
  const showSheet = (sheetId: string) => {
    const workbook = api.getActiveWorkbook();
    const sheet = workbook?.getSheetBySheetId(sheetId);
    if (workbook && sheet && workbook.getActiveSheet().getSheetId() !== sheetId) workbook.setActiveSheet(sheet);
    return sheet ?? null;
  };
  const save = (): boolean => {
    const current = live.current;
    if (!current) return true;
    if (current.text !== current.before && (locked || !writeEntry(engine, current.place, current.text))) {
      tell("phoneScreens.sheets.notSaved");
      return false;
    }
    showSheet(current.place.sheetId);
    forget();
    return true;
  };
  const finish = (): boolean => {
    if (!save()) return false;
    show(null);
    field.current?.blur();
    return true;
  };
  const finishLatest = useRef(finish);
  finishLatest.current = finish;

  const open = (place: Place, selectAll = false) => {
    const entry = readEntry(engine, place);
    const node = field.current;
    if (!entry || !node || locked) return;
    selects.current = selectAll;
    begin(place, entry);
    node.inputMode = entry.keyboard === "numbers" ? "decimal" : "text";
    hold(() => node.focus({ preventScroll: true }));
  };
  const nextPlace = (by: { rows: number; columns: number }): Place | null => {
    const from = live.current?.place;
    const sheet = from ? api.getActiveWorkbook()?.getSheetBySheetId(from.sheetId) : null;
    return from && sheet ? nextCell(sheet, from, by) : null;
  };
  const step = (by: { rows: number; columns: number }) => {
    const next = nextPlace(by);
    if (!next) return finish();
    if (!save()) return false;
    const sheet = showSheet(next.sheetId);
    if (!sheet) return finish();
    hold(() => {
      chooseRange(sheet, cellAt(sheet, next.row, next.column));
      open(next, true);
    });
    return true;
  };

  const put = (text: string, caret: number) => {
    const node = field.current;
    const current = live.current;
    if (!node || !current) return;
    node.value = text;
    node.setSelectionRange(caret, caret);
    show({ ...current, text });
  };
  const type = (text: string) => {
    const current = live.current;
    if (!current) return;
    forget();
    show({ ...current, text });
  };
  const press = (key: string) => {
    const node = field.current;
    if (!node || !live.current) return;
    const { selectionStart, selectionEnd, value } = node;
    forget();
    put(`${value.slice(0, selectionStart)}${key}${value.slice(selectionEnd)}`, selectionStart + key.length);
  };
  const turnKeyboard = () => {
    const node = field.current;
    const current = live.current;
    if (!node || !current) return;
    const keyboard = current.keyboard === "numbers" ? "letters" : "numbers";
    const { selectionStart, selectionEnd } = node;
    show({ ...current, keyboard });
    node.inputMode = keyboard === "numbers" ? "decimal" : "text";
    hold(() => {
      node.blur();
      node.focus({ preventScroll: true });
    });
    node.setSelectionRange(selectionStart, selectionEnd);
  };

  const points = (): boolean => {
    const node = field.current;
    const current = live.current;
    return Boolean(node && current && pointsAtCells(current.text, node.selectionEnd, last.current));
  };
  const refer = (range: GridRange): boolean => {
    const node = field.current;
    const current = live.current;
    const sheet = activeSheet(api);
    if (!node || !current || !sheet || !points()) return false;
    const address = addressOf(range);
    const sheetId = sheet.getSheetId();
    const reference = sheetId === current.place.sheetId ? address : `${sheetReference(sheet.getSheetName())}${address}`;
    const made = withReference(current.text, node.selectionEnd, reference, last.current);
    if (made.text === current.text) return true;
    put(made.text, made.last.end);
    last.current = made.last;
    setPointed({ sheetId, range: address });
    return true;
  };

  const editing = draft !== null;
  const place = draft?.place ?? null;
  useBackCloses(editing, () => void finishLatest.current());
  useEffect(() => (editing ? holdWriting({ done: () => void finishLatest.current() }) : undefined), [editing]);

  useLayoutEffect(() => {
    if (!place || !selects.current) return;
    selects.current = false;
    field.current?.select();
  }, [place]);

  useEffect(() => {
    const node = host.current;
    if (!place || !node) return;
    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          const top = strip.current?.getBoundingClientRect().top;
          const { bottom } = node.getBoundingClientRect();
          bringToSight(api, node, place, top === undefined ? 0 : Math.max(0, bottom - top));
        });
      });
    };
    const observer = new ResizeObserver(follow);
    observer.observe(node);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [api, host, strip, place]);

  useEffect(() => {
    if (!editing) return;
    const subscription = api.addEvent(api.Event.CommandExecuted, (event) => {
      const current = live.current;
      const change = current ? lineChangeOf(event.id, event.params) : null;
      if (!current || !change) return;
      const moved = movedPlace(current.place, change);
      if (moved === current.place) return;
      if (moved) return show({ ...current, place: moved });
      show(null);
      last.current = null;
      setPointed(null);
      field.current?.blur();
      tell("phoneScreens.sheets.gone");
    });
    return () => subscription.dispose();
  }, [api, editing, show, tell]);

  return {
    field,
    draft,
    pointed,
    begin,
    open,
    finish,
    step,
    type,
    press,
    points,
    refer,
    turnKeyboard,
    holdsFocus: () => holding.current,
    keepsFocus: hold,
    leave: () => {
      if (!holding.current && live.current) finish();
    },
    discard: () => {
      show(null);
      forget();
      field.current?.blur();
    },
  };
}

export type CellDraft = ReturnType<typeof useCellDraft>;
