import type { UniverRange, UniverSheet, UniverWorkbook } from "@polen/shared/spreadsheet";

export type LineAxis = "rows" | "columns";

export type SheetLines = Record<LineAxis, readonly string[]>;

export type SheetSpan = { sheetId: string; start: number; end: number };

export type SheetStep =
  | ({ type: "insert" | "remove" | "hide" | "show"; axis: LineAxis } & SheetSpan)
  | ({ type: "size"; axis: LineAxis; size: number } & SheetSpan)
  | ({ type: "fit" } & SheetSpan)
  | { type: "count"; axis: LineAxis; sheetId: string; count: number }
  | { type: "rename"; sheetId: string; name: string; oldName: string }
  | { type: "merge" | "unmerge"; sheetId: string; ranges: UniverRange[] }
  | { type: "freeze"; sheetId: string; freeze: NonNullable<UniverSheet["freeze"]> };

export type SheetDefaults = { columnWidth: number };

export function runsOf(positions: readonly number[]): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = [];
  for (const position of positions) {
    const last = runs.at(-1);
    if (last && last.end === position - 1) last.end = position;
    else runs.push({ start: position, end: position });
  }
  return runs;
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, at) => right[at] === id);
}

function axisLineSteps(
  sheetId: string,
  axis: LineAxis,
  shown: readonly string[],
  next: readonly string[],
): SheetStep[] | null {
  const nextIds = new Set(next);
  const shownIds = new Set(shown);
  const kept = shown.filter((id) => nextIds.has(id));
  if (
    !sameOrder(
      kept,
      next.filter((id) => shownIds.has(id)),
    )
  )
    return null;
  const removed = shown.flatMap((id, at) => (nextIds.has(id) ? [] : [at]));
  const steps: SheetStep[] = runsOf(removed)
    .reverse()
    .map((run) => ({ type: "remove", axis, sheetId, ...run }));
  let length = kept.length;
  for (const run of runsOf(next.flatMap((id, at) => (shownIds.has(id) ? [] : [at])))) {
    const count = run.end - run.start + 1;
    if (run.start < length) steps.push({ type: "insert", axis, sheetId, ...run });
    length += count;
  }
  return steps;
}

export function lineSteps(
  shown: ReadonlyMap<string, SheetLines>,
  next: ReadonlyMap<string, SheetLines>,
): SheetStep[] | null {
  const steps: SheetStep[] = [];
  for (const [sheetId, lines] of next) {
    const before = shown.get(sheetId);
    if (!before) continue;
    for (const axis of ["rows", "columns"] as const) {
      const axisSteps = axisLineSteps(sheetId, axis, before[axis], lines[axis]);
      if (!axisSteps) return null;
      steps.push(...axisSteps);
    }
  }
  return steps;
}

type LineData = Record<number, { size?: number; hidden: boolean }>;

function lineData(sheet: UniverSheet, axis: LineAxis): LineData {
  const data: LineData = {};
  if (axis === "columns") {
    for (const [at, column] of Object.entries(sheet.columnData ?? {})) {
      data[Number(at)] = { size: column.w, hidden: column.hd === 1 };
    }
  } else {
    for (const [at, row] of Object.entries(sheet.rowData ?? {})) {
      data[Number(at)] = { size: row.h, hidden: row.hd === 1 };
    }
  }
  return data;
}

function lineDataSteps(
  sheetId: string,
  axis: LineAxis,
  current: UniverSheet,
  next: UniverSheet,
  defaultSize: number | null,
): SheetStep[] {
  const before = lineData(current, axis);
  const after = lineData(next, axis);
  const positions = [...new Set([...Object.keys(before), ...Object.keys(after)].map(Number))].sort(
    (left, right) => left - right,
  );
  const sized = new Map<number | null, number[]>();
  const hidden: number[] = [];
  const shown: number[] = [];
  for (const position of positions) {
    const was = before[position];
    const now = after[position];
    const size = now?.size ?? defaultSize;
    if ((was?.size ?? defaultSize) !== size) {
      const group = sized.get(size);
      if (group) group.push(position);
      else sized.set(size, [position]);
    }
    if ((was?.hidden ?? false) !== (now?.hidden ?? false)) (now?.hidden ? hidden : shown).push(position);
  }
  return [
    ...[...sized].flatMap(([size, at]) =>
      runsOf(at).map((run): SheetStep =>
        size === null ? { type: "fit", sheetId, ...run } : { type: "size", axis, sheetId, size, ...run },
      ),
    ),
    ...runsOf(hidden).map((run): SheetStep => ({ type: "hide", axis, sheetId, ...run })),
    ...runsOf(shown).map((run): SheetStep => ({ type: "show", axis, sheetId, ...run })),
  ];
}

function rangeKey(range: UniverRange): string {
  return `${range.startRow}:${range.startColumn}:${range.endRow}:${range.endColumn}`;
}

function mergeSteps(sheetId: string, current: UniverSheet, next: UniverSheet): SheetStep[] {
  const before = new Map((current.mergeData ?? []).map((range) => [rangeKey(range), range]));
  const after = new Map((next.mergeData ?? []).map((range) => [rangeKey(range), range]));
  const removed = [...before].filter(([key]) => !after.has(key)).map(([, range]) => range);
  const added = [...after].filter(([key]) => !before.has(key)).map(([, range]) => range);
  return [
    ...(removed.length > 0 ? [{ type: "unmerge" as const, sheetId, ranges: removed }] : []),
    ...(added.length > 0 ? [{ type: "merge" as const, sheetId, ranges: added }] : []),
  ];
}

const noFreeze = { xSplit: 0, ySplit: 0, startRow: -1, startColumn: -1 };

export function layoutSteps(
  current: UniverWorkbook,
  next: UniverWorkbook,
  defaults: SheetDefaults,
): SheetStep[] | null {
  if (!sameOrder(current.sheetOrder, next.sheetOrder)) return null;
  const steps: SheetStep[] = [];
  for (const sheetId of next.sheetOrder) {
    const before = current.sheets[sheetId];
    const after = next.sheets[sheetId];
    if (!before || !after) return null;
    if (after.name !== undefined && before.name !== after.name) {
      steps.push({ type: "rename", sheetId, name: after.name, oldName: before.name ?? "" });
    }
    if ((after.rowCount ?? 0) > (before.rowCount ?? 0)) {
      steps.push({ type: "count", axis: "rows", sheetId, count: after.rowCount ?? 0 });
    }
    if ((after.columnCount ?? 0) > (before.columnCount ?? 0)) {
      steps.push({ type: "count", axis: "columns", sheetId, count: after.columnCount ?? 0 });
    }
    steps.push(...lineDataSteps(sheetId, "columns", before, after, defaults.columnWidth));
    steps.push(...lineDataSteps(sheetId, "rows", before, after, null));
    steps.push(...mergeSteps(sheetId, before, after));
    const freeze = after.freeze ?? noFreeze;
    const was = before.freeze ?? noFreeze;
    if (freeze.xSplit !== was.xSplit || freeze.ySplit !== was.ySplit) steps.push({ type: "freeze", sheetId, freeze });
  }
  return steps;
}
