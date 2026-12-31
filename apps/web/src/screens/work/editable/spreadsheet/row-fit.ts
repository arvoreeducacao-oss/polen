export type RowsToFit = readonly number[] | "all";

export type RowFitTarget = {
  rowsToFit(sheetId: string, rows: RowsToFit): number[];
  fit(sheetId: string, rows: readonly number[]): void;
  shownSheet(): string | null;
};

export type RowFitter = {
  restart(): void;
  sheetShown(): void;
  changed(sheetId: string, rows: RowsToFit): void;
  dispose(): void;
};

export const rowsFittedAtOnce = 200;

export function createRowFitter(target: RowFitTarget): RowFitter {
  const fitted = new Set<string>();
  let waiting: { sheetId: string; rows: readonly number[]; from: number }[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    waiting = [];
  };

  const next = () => {
    timer = null;
    const [first, ...others] = waiting;
    if (!first) return;
    waiting = others;
    start(first.sheetId, first.rows, first.from);
  };

  const start = (sheetId: string, rows: readonly number[], from = 0) => {
    const end = from + rowsFittedAtOnce;
    if (rows.length > from) target.fit(sheetId, rows.slice(from, end));
    if (rows.length > end) waiting.push({ sheetId, rows, from: end });
    if (waiting.length > 0 && timer === null) timer = setTimeout(next, 0);
  };

  const sheetShown = () => {
    const sheetId = target.shownSheet();
    if (sheetId === null || fitted.has(sheetId)) return;
    fitted.add(sheetId);
    waiting = waiting.filter((task) => task.sheetId !== sheetId);
    start(sheetId, target.rowsToFit(sheetId, "all"));
  };

  return {
    restart: () => {
      stop();
      fitted.clear();
      sheetShown();
    },
    sheetShown,
    changed: (sheetId, rows) => {
      if (!fitted.has(sheetId)) return;
      if (rows === "all") {
        fitted.delete(sheetId);
        sheetShown();
        return;
      }
      start(sheetId, target.rowsToFit(sheetId, rows));
    },
    dispose: () => {
      stop();
      fitted.clear();
    },
  };
}
