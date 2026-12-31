import {
  widgetLimits,
  widgetSizes,
  type WidgetCondition,
  type WidgetPieceRecipe,
  type WidgetReading,
  type WidgetRecipe,
  type WidgetSize,
} from "./recipe.ts";
import { fillLink, fillNumber, fillText, isBlank, missingField, type WidgetScope } from "./template.ts";
import {
  addDays,
  addMonths,
  dayIn,
  dayOf,
  formatValue,
  instantOf,
  monthLabel,
  monthStart,
  numberOf,
  valueAt,
  weekdayLabel,
  dateLabel,
  weekStart,
  withDates,
  type WidgetClock,
} from "./values.ts";
import {
  WidgetView,
  type WidgetViewBar,
  type WidgetViewPiece,
  type WidgetViewRow,
  type WidgetViewSlice,
} from "./view.ts";

export type FilledWidget = {
  view: WidgetView | null;
  problems: string[];
  leftOut: string[];
  rows: number;
  fields: string[];
};

const roomBelowTitle: Record<WidgetSize, number> = { small: 112, medium: 112, large: 308 };
const pieceHeight = {
  text: 22,
  twoLines: 40,
  number: 38,
  numberLabel: 22,
  progress: 20,
  bars: 72,
  next: 50,
  row: 23,
  tallRow: 54,
  button: 52,
};
const ringHeight: Record<WidgetSize, number> = { small: 104, medium: 104, large: 120 };
const longestCenter = 7;
const splitShape: Record<WidgetSize, { bar: number; line: number; across: number }> = {
  small: { bar: 28, line: 20, across: 1 },
  medium: { bar: 28, line: 22, across: 2 },
  large: { bar: 30, line: 32, across: 1 },
};
const slicesIn: Record<WidgetSize, number> = { small: 4, medium: 4, large: widgetLimits.slices };
const fewestSlices = 2;
const smallLine = 18;
const barsIn: Record<WidgetSize, number> = { small: 5, medium: widgetLimits.bars, large: widgetLimits.bars };
const maxFields = 40;

export function jsonIn(text: string): unknown {
  const trimmed = text.trim();
  const starts = [trimmed.indexOf("{"), trimmed.indexOf("[")].filter((at) => at >= 0).sort((a, b) => a - b);
  for (const start of starts) {
    const close = trimmed[start] === "{" ? "}" : "]";
    const end = trimmed.lastIndexOf(close);
    if (end <= start) continue;
    try {
      return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
    } catch {
      continue;
    }
  }
  return undefined;
}

function listsIn(value: unknown, path = "", depth = 0): string[] {
  if (Array.isArray(value)) return path ? [path] : [];
  if (typeof value !== "object" || value === null || depth > 2) return [];
  return Object.entries(value).flatMap(([key, item]) => listsIn(item, path ? `${path}.${key}` : key, depth + 1));
}

export function fieldsIn(value: unknown, path = "", depth = 0): string[] {
  if (Array.isArray(value)) return path ? [`${path} (list)`] : [];
  if (typeof value !== "object" || value === null || depth > 2) return path ? [path] : [];
  return Object.entries(value)
    .flatMap(([key, item]) => fieldsIn(item, path ? `${path}.${key}` : key, depth + 1))
    .slice(0, maxFields);
}

function rowsOf(result: unknown, items: string | undefined, problems: Set<string>): unknown[] | null {
  if (items) {
    const found = valueAt(result, items);
    if (Array.isArray(found)) return found;
    const lists = Array.isArray(result) ? "the whole result, so leave items out" : listsIn(result).join(", ") || "none";
    problems.add(`"${items}" is not a list in the data. Lists there: ${lists}.`);
    return null;
  }
  if (Array.isArray(result)) return result;
  const [only, ...others] = listsIn(result);
  if (!only || others.length > 0) return null;
  const found = valueAt(result, only);
  return Array.isArray(found) ? found : null;
}

const calendarDay = /^\d{4}-\d{2}-\d{2}$/;

function sameValue(value: unknown, wanted: unknown, timeZone: string): boolean {
  if (Array.isArray(value)) return value.some((item) => sameValue(item, wanted, timeZone));
  if (String(value).toLowerCase() === String(wanted).toLowerCase()) return true;
  return typeof wanted === "string" && calendarDay.test(wanted) && dayOf(value, timeZone) === wanted;
}

function order(value: unknown, wanted: unknown, timeZone: string): number | null {
  if (typeof wanted === "string" && numberOf(wanted) === null) {
    if (calendarDay.test(wanted) || (typeof value === "string" && calendarDay.test(value))) {
      const [day, limit] = [dayOf(value, timeZone), dayOf(wanted, timeZone)];
      return day === null || limit === null ? null : day.localeCompare(limit);
    }
    const [left, right] = [instantOf(value), instantOf(wanted)];
    return left === null || right === null ? null : left - right;
  }
  const [left, right] = [numberOf(value), numberOf(wanted)];
  return left === null || right === null ? null : left - right;
}

export function meets(row: unknown, condition: WidgetCondition, clock: WidgetClock): boolean {
  const value = valueAt(row, condition.field);
  if (condition.is === "empty") return isBlank(value);
  if (condition.is === "filled") return !isBlank(value);
  const wanted = withDates(condition.value ?? null, clock);
  const options = Array.isArray(wanted) ? wanted : [wanted];
  if (condition.is === "equal") return options.some((option) => sameValue(value, option, clock.timeZone));
  if (condition.is === "not_equal") return !options.some((option) => sameValue(value, option, clock.timeZone));
  if (condition.is === "contains") {
    const text = Array.isArray(value) ? value.map(String).join(" ") : String(value ?? "");
    return options.some((option) => text.toLowerCase().includes(String(option).toLowerCase()));
  }
  const compared = order(value, options[0], clock.timeZone);
  if (compared === null) return false;
  if (condition.is === "before") return compared < 0;
  if (condition.is === "after") return compared > 0;
  return condition.is === "at_least" ? compared >= 0 : compared <= 0;
}

function sorted(rows: unknown[], sort: WidgetReading["sort"]): unknown[] {
  if (!sort) return rows;
  const direction = sort.order === "desc" ? -1 : 1;
  return rows.toSorted((left, right) => {
    const [a, b] = [valueAt(left, sort.by), valueAt(right, sort.by)];
    if (isBlank(a) || isBlank(b)) return Number(isBlank(a)) - Number(isBlank(b));
    const [first, second] = [numberOf(a), numberOf(b)];
    if (first !== null && second !== null) return (first - second) * direction;
    const [from, to] = [instantOf(a), instantOf(b)];
    if (from !== null && to !== null) return (from - to) * direction;
    return String(a).localeCompare(String(b)) * direction;
  });
}

type Face = { size: WidgetSize; scope: WidgetScope; room: number; usedNext: boolean; leftOut: string[] };

function shareOf(value: number, whole: number): number {
  return whole > 0 ? Math.min(1, Math.max(0, value / whole)) : 0;
}

function asNumber(value: number, clock: WidgetClock): string {
  return formatValue(value, { name: "number", argument: null }, clock, {});
}

function barsFrom(entries: { label: string; value: number }[], marked: (index: number) => boolean, clock: WidgetClock) {
  const highest = Math.max(0, ...entries.map((entry) => entry.value));
  return entries.map((entry, index): WidgetViewBar => ({
    label: entry.label,
    value: asNumber(entry.value, clock),
    share: shareOf(entry.value, highest),
    marked: marked(index),
  }));
}

function barsPiece(
  piece: Extract<WidgetPieceRecipe, { type: "bars" }>,
  scope: WidgetScope,
  most: number,
): WidgetViewPiece | null {
  const entries = scope.rows.slice(0, most).map((row) => {
    const at = { ...scope, row };
    return { label: fillText(piece.label, at), value: fillNumber(piece.value, at) ?? 0 };
  });
  if (entries.length === 0) return null;
  const highest = Math.max(...entries.map((entry) => entry.value));
  const marks: Record<typeof piece.mark, number> = {
    none: -1,
    first: 0,
    last: entries.length - 1,
    highest: entries.findIndex((entry) => entry.value === highest),
  };
  return { type: "bars", bars: barsFrom(entries, (index) => index === marks[piece.mark], scope.clock) };
}

const unitStart = { day: (day: string) => day, week: weekStart, month: monthStart };
const unitBefore = {
  day: (day: string, count: number) => addDays(day, -count),
  week: (day: string, count: number) => addDays(day, -7 * count),
  month: (day: string, count: number) => addMonths(day, -count),
};

function barsByDatePiece(
  piece: Extract<WidgetPieceRecipe, { type: "bars_by_date" }>,
  scope: WidgetScope,
  most: number,
): WidgetViewPiece {
  const { clock, rows } = scope;
  const last = Math.min(piece.last, most);
  const start = unitStart[piece.unit];
  const current = start(dayIn(clock.now, clock.timeZone));
  const starts = Array.from({ length: last }, (_, index) => unitBefore[piece.unit](current, last - 1 - index));
  const totals = new Map(starts.map((day) => [day, 0]));
  let dated = 0;
  for (const row of rows) {
    const day = dayOf(valueAt(row, piece.date), clock.timeZone);
    if (!day) continue;
    dated += 1;
    const from = start(day);
    const total = totals.get(from);
    if (total !== undefined) totals.set(from, total + (piece.sum ? (numberOf(valueAt(row, piece.sum)) ?? 0) : 1));
  }
  if (rows.length > 0 && dated === 0) scope.problems.add(`"${piece.date}" has no date in any row.`);
  const label = (day: string) => {
    if (piece.unit === "month") return monthLabel(day, clock.locale, "short");
    return piece.unit === "week" ? dateLabel(day, clock.locale) : weekdayLabel(day, clock.locale);
  };
  const entries = starts.map((day) => ({ label: label(day), value: totals.get(day) ?? 0 }));
  return { type: "bars", bars: barsFrom(entries, (index) => index === entries.length - 1, clock) };
}

function wholeOf(
  piece: Extract<WidgetPieceRecipe, { type: "progress" | "ring" }>,
  scope: WidgetScope,
): { value: number; total: number } | null {
  const [value, total] = [fillNumber(piece.value, scope), fillNumber(piece.total, scope)];
  if (value !== null && total !== null) return { value, total };
  scope.problems.add(`${piece.type} needs a number in value and in total.`);
  return null;
}

function ringPiece(piece: Extract<WidgetPieceRecipe, { type: "ring" }>, scope: WidgetScope): WidgetViewPiece | null {
  const whole = wholeOf(piece, scope);
  if (!whole) return null;
  const share = shareOf(whole.value, whole.total);
  const counted = `${asNumber(whole.value, scope.clock)}/${asNumber(whole.total, scope.clock)}`;
  const center = counted.length <= longestCenter ? counted : `${Math.round(share * 100)}%`;
  return { type: "ring", share, center, label: orNull(piece.label, scope) };
}

function splitPiece(piece: Extract<WidgetPieceRecipe, { type: "split" }>, face: Face): WidgetViewPiece | null {
  const { scope, size } = face;
  const { sum } = piece;
  if (scope.rows.length === 0) return null;
  if (sum && scope.rows.every((row) => valueAt(row, sum) === undefined)) scope.problems.add(missingField(sum));
  const totals = new Map<string, number>();
  let left = 0;
  for (const row of scope.rows) {
    const amount = Math.max(0, sum ? (numberOf(valueAt(row, sum)) ?? 0) : 1);
    const label = fillText(`{${piece.by}|word}`, { ...scope, row });
    if (label) totals.set(label, (totals.get(label) ?? 0) + amount);
    else left += amount;
  }
  const groups = [...totals].filter(([, value]) => value > 0).toSorted((a, b) => b[1] - a[1]);
  const { bar, line, across } = splitShape[size];
  const most = Math.min(slicesIn[size], Math.floor((face.room - bar) / line) * across);
  if (most < fewestSlices) {
    face.leftOut.push(`split in ${size}`);
    return null;
  }
  const fits = groups.length + (left > 0 ? 1 : 0) <= most;
  const kept = fits ? groups : groups.slice(0, most - 1);
  const rest = left + groups.slice(kept.length).reduce((total, [, value]) => total + value, 0);
  const entries = rest > 0 ? [...kept, [fillText(piece.rest, scope), rest] as const] : kept;
  const whole = entries.reduce((total, [, value]) => total + value, 0);
  if (whole === 0) return null;
  return {
    type: "split",
    slices: entries.map(([label, value]): WidgetViewSlice => ({
      label,
      value: asNumber(value, scope.clock),
      share: shareOf(value, whole),
    })),
  };
}

function orNull(template: string | undefined, scope: WidgetScope): string | null {
  return template ? fillText(template, scope) || null : null;
}

function nextPiece(piece: Extract<WidgetPieceRecipe, { type: "next" }>, scope: WidgetScope): WidgetViewPiece | null {
  if (scope.rows.length === 0) return null;
  const at = { ...scope, row: scope.rows[0] };
  const title = fillText(piece.title, at);
  if (!title) return null;
  const link = piece.button ? fillLink(piece.button.link, at) : null;
  const label = piece.button ? fillText(piece.button.label, at) : "";
  return {
    type: "next",
    lead: orNull(piece.lead, at),
    title,
    detail: orNull(piece.detail, at),
    button: link && label ? { label, link } : null,
  };
}

function listPiece(piece: Extract<WidgetPieceRecipe, { type: "list" }>, face: Face): WidgetViewPiece | null {
  const rowHeight = piece.detail ? pieceHeight.tallRow : pieceHeight.row;
  const fits = Math.min(widgetLimits.rows, Math.floor(face.room / rowHeight));
  const waiting = face.scope.rows.slice(face.usedNext ? 1 : 0);
  if (waiting.length > 0 && fits === 0) face.leftOut.push(`list in ${face.size}`);
  const rows = waiting
    .flatMap((row): WidgetViewRow[] => {
      const at = { ...face.scope, row };
      const title = fillText(piece.title, at);
      if (!title) return [];
      return [
        {
          lead: orNull(piece.lead, at),
          title,
          detail: orNull(piece.detail, at),
          link: piece.link ? fillLink(piece.link, at) : null,
        },
      ];
    })
    .slice(0, fits);
  return rows.length > 0 ? { type: "list", rows } : null;
}

function heightOf(piece: WidgetViewPiece, size: WidgetSize): number {
  if (piece.type === "text")
    return size === "small" && piece.text.length > smallLine ? pieceHeight.twoLines : pieceHeight.text;
  if (piece.type === "number") return pieceHeight.number + (piece.label ? pieceHeight.numberLabel : 0);
  if (piece.type === "ring") return ringHeight[size];
  if (piece.type === "split") {
    const { bar, line, across } = splitShape[size];
    return bar + Math.ceil(piece.slices.length / across) * line;
  }
  if (piece.type === "next") return size === "small" ? roomBelowTitle.small : pieceHeight.next;
  if (piece.type === "list")
    return piece.rows.length * (piece.rows.some((row) => row.detail) ? pieceHeight.tallRow : pieceHeight.row);
  return pieceHeight[piece.type];
}

function fillPiece(piece: WidgetPieceRecipe, face: Face): WidgetViewPiece | null {
  const { scope } = face;
  switch (piece.type) {
    case "text": {
      const text = fillText(piece.text, scope);
      return text ? { type: "text", text, tone: piece.tone } : null;
    }
    case "number": {
      const value = fillText(piece.value, scope);
      return value ? { type: "number", value, label: orNull(piece.label, scope) } : null;
    }
    case "progress": {
      const whole = wholeOf(piece, scope);
      return whole ? { type: "progress", share: shareOf(whole.value, whole.total) } : null;
    }
    case "ring":
      return ringPiece(piece, scope);
    case "split":
      return splitPiece(piece, face);
    case "bars":
      return barsPiece(piece, scope, barsIn[face.size]);
    case "bars_by_date":
      return barsByDatePiece(piece, scope, barsIn[face.size]);
    case "next":
      return nextPiece(piece, scope);
    case "list":
      return listPiece(piece, face);
    case "button": {
      const link = fillLink(piece.link, scope);
      const label = fillText(piece.label, scope);
      return link && label ? { type: "button", label, link } : null;
    }
  }
}

type FilledFace = { filled: WidgetViewPiece[]; leftOut: string[] };

function piecesThatFit(size: WidgetSize, pieces: readonly WidgetPieceRecipe[], scope: WidgetScope): FilledFace {
  const leftOut: string[] = [];
  const face: Face = { size, scope, room: roomBelowTitle[size], usedNext: false, leftOut };
  const filled: WidgetViewPiece[] = [];
  for (const recipe of pieces) {
    const piece = fillPiece(recipe, face);
    if (!piece) continue;
    const height = heightOf(piece, size);
    if (height > face.room) {
      leftOut.push(`${piece.type} in ${size}`);
      continue;
    }
    face.room -= height;
    if (piece.type === "next") face.usedNext = true;
    filled.push(piece);
  }
  return { filled, leftOut };
}

function slicesShown({ filled }: FilledFace): number {
  return filled.reduce((shown, piece) => shown + (piece.type === "split" ? piece.slices.length : 0), 0);
}

function withoutLabel(piece: WidgetPieceRecipe): WidgetPieceRecipe {
  return piece.type === "number" ? { ...piece, label: undefined } : piece;
}

function fillFace(size: WidgetSize, pieces: readonly WidgetPieceRecipe[], scope: WidgetScope): FilledFace {
  const face = piecesThatFit(size, pieces, scope);
  if (size !== "medium" || !pieces.some((piece) => piece.type === "split")) return face;
  const tighter = piecesThatFit(size, pieces.map(withoutLabel), scope);
  return slicesShown(tighter) > Math.max(slicesShown(face), fewestSlices) ? tighter : face;
}

export function readingInput(recipe: WidgetRecipe, clock: WidgetClock): Record<string, unknown> {
  return Object.fromEntries(Object.entries(recipe.reading.input).map(([key, value]) => [key, withDates(value, clock)]));
}

const unreadable = "The tool did not answer with data a widget can read.";

function unknownFields(recipe: WidgetRecipe, found: readonly unknown[]): string[] {
  if (found.length === 0) return [];
  const named = [
    ...recipe.reading.where.filter((rule) => rule.is !== "empty").map((rule) => rule.field),
    ...(recipe.reading.sort ? [recipe.reading.sort.by] : []),
  ];
  return named.filter((path) => found.every((row) => valueAt(row, path) === undefined)).map(missingField);
}

export function fillWidget(recipe: WidgetRecipe, output: string, clock: WidgetClock): FilledWidget {
  const result = jsonIn(output);
  if (result === undefined) return { view: null, problems: [unreadable], leftOut: [], rows: 0, fields: [] };
  const problems = new Set<string>();
  const found = rowsOf(result, recipe.reading.items, problems);
  const fields = fieldsIn(found?.[0] ?? result);
  if (recipe.reading.items && !found) return { view: null, problems: [...problems], leftOut: [], rows: 0, fields };
  for (const problem of unknownFields(recipe, found ?? [])) problems.add(problem);
  const kept = (found ?? []).filter((row) => recipe.reading.where.every((rule) => meets(row, rule, clock)));
  const rows = sorted(kept, recipe.reading.sort);
  const scope: WidgetScope = { row: undefined, rows, result, clock, words: recipe.words, problems };
  const empty = found !== null && rows.length === 0 ? recipe.whenEmpty : undefined;
  const emptyFace: WidgetPieceRecipe[] | null = empty
    ? [
        { type: "text", text: empty.title, tone: "strong" },
        ...(empty.detail ? [{ type: "text" as const, text: empty.detail, tone: "muted" as const }] : []),
      ]
    : null;
  const filledFaces = widgetSizes.map((size) => ({ size, ...fillFace(size, emptyFace ?? recipe.faces[size], scope) }));
  const leftOut = filledFaces.flatMap((face) => face.leftOut);
  const faces = Object.fromEntries(filledFaces.map((face) => [face.size, face.filled]));
  const view = WidgetView.safeParse({
    schemaVersion: 1,
    title: recipe.title,
    note: emptyFace ? null : orNull(recipe.note, scope),
    link: recipe.link ? fillLink(recipe.link, scope) : null,
    readAt: new Date(clock.now).toISOString(),
    faces,
  });
  if (!view.success)
    return { view: null, problems: ["The widget came out too long to show."], leftOut, rows: rows.length, fields };
  const blank = widgetSizes.filter((size) => view.data.faces[size].length === 0);
  if (blank.length > 0)
    problems.add(
      `Nothing to show in ${blank.join(", ")}.${rows.length === 0 && !recipe.whenEmpty ? " No row passed the filter now, so say in whenEmpty what to show then." : ""}`,
    );
  return { view: view.data, problems: [...problems], leftOut, rows: rows.length, fields };
}
