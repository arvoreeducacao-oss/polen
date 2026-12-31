import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRowFitter, rowsFittedAtOnce } from "./row-fit.ts";

function sheets(rowsOf: Record<string, number[]>) {
  const state = {
    shown: (Object.keys(rowsOf)[0] ?? null) as string | null,
    fits: [] as { sheetId: string; rows: number[] }[],
  };
  const fitter = createRowFitter({
    rowsToFit: (sheetId, rows) => (rowsOf[sheetId] ?? []).filter((row) => rows === "all" || rows.includes(row)),
    fit: (sheetId, rows) => state.fits.push({ sheetId, rows: [...rows] }),
    shownSheet: () => state.shown,
  });
  return { state, fitter };
}

describe("createRowFitter", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("fits the shown sheet at once and another sheet the first time it is shown", () => {
    const { state, fitter } = sheets({ plan: [0, 2], notes: [5] });
    fitter.restart();
    expect(state.fits).toEqual([{ sheetId: "plan", rows: [0, 2] }]);
    state.shown = "notes";
    fitter.sheetShown();
    state.shown = "plan";
    fitter.sheetShown();
    expect(state.fits).toEqual([
      { sheetId: "plan", rows: [0, 2] },
      { sheetId: "notes", rows: [5] },
    ]);
  });

  it("waits for the sheet to be drawn before fitting it", () => {
    const { state, fitter } = sheets({ plan: [0, 2] });
    state.shown = null;
    fitter.restart();
    expect(state.fits).toEqual([]);
    state.shown = "plan";
    fitter.sheetShown();
    expect(state.fits).toEqual([{ sheetId: "plan", rows: [0, 2] }]);
  });

  it("fits a long sheet in parts, and stops when the editor closes", () => {
    const rows = Array.from({ length: rowsFittedAtOnce * 3 }, (_, row) => row);
    const { state, fitter } = sheets({ plan: rows });
    fitter.restart();
    expect(state.fits.map((fit) => fit.rows.length)).toEqual([rowsFittedAtOnce]);
    vi.advanceTimersToNextTimer();
    expect(state.fits.flatMap((fit) => fit.rows)).toEqual(rows.slice(0, rowsFittedAtOnce * 2));
    fitter.dispose();
    vi.runAllTimers();
    expect(state.fits).toHaveLength(2);
  });

  it("fits only the rows someone else wrote, and the whole sheet when its layout changed", () => {
    const { state, fitter } = sheets({ plan: [0, 2, 4] });
    fitter.restart();
    state.fits.length = 0;
    fitter.changed("plan", [1, 2]);
    fitter.changed("plan", "all");
    expect(state.fits).toEqual([
      { sheetId: "plan", rows: [2] },
      { sheetId: "plan", rows: [0, 2, 4] },
    ]);
  });

  it("leaves a changed sheet nobody opened until it is shown", () => {
    const { state, fitter } = sheets({ plan: [], notes: [1, 3] });
    fitter.restart();
    fitter.changed("notes", [1]);
    expect(state.fits).toEqual([]);
    state.shown = "notes";
    fitter.sheetShown();
    expect(state.fits).toEqual([{ sheetId: "notes", rows: [1, 3] }]);
  });
});
