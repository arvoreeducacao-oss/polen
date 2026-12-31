import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import { SheetStrip } from "./sheet-strip.tsx";
import type { CellDraft, Draft } from "./use-cell-draft.ts";
import type { Chosen } from "./use-chosen.ts";

const place = { sheetId: "sales", row: 2, column: 3 };
const total: Chosen = {
  place,
  address: "D3",
  entry: { text: "=B3+C3", shown: "8.950", isFormula: true, keyboard: "letters" },
  totals: null,
};

function cellWith(draft: Draft | null): CellDraft {
  const nothing = vi.fn();
  return {
    field: createRef<HTMLTextAreaElement>(),
    draft,
    pointed: null,
    begin: nothing,
    open: nothing,
    finish: () => true,
    step: () => true,
    type: nothing,
    press: nothing,
    points: () => false,
    refer: () => false,
    turnKeyboard: nothing,
    holdsFocus: () => false,
    keepsFocus: nothing,
    leave: nothing,
    discard: nothing,
  };
}

function strip(chosen: Chosen | null, change: { draft?: Draft; locked?: boolean; changedCount?: number } = {}) {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <SheetStrip
        strip={createRef<HTMLDivElement>()}
        cell={cellWith(change.draft ?? null)}
        chosen={chosen}
        locked={change.locked ?? false}
        changedCount={change.changedCount ?? null}
        onTools={() => undefined}
      />
    </I18nProvider>,
  );
}

describe("the strip of a spreadsheet", () => {
  it("shows the address, the formula and the result of the chosen cell", () => {
    const html = strip(total);
    expect(html).toContain(">D3<");
    expect(html).toContain(">=B3+C3</textarea>");
    expect(html).toContain(">8.950<");
    expect(html).toContain('aria-label="Tools"');
    expect(html).not.toContain("Formula signs");
  });

  it("has the formula signs and the next cells while someone writes", () => {
    const draft: Draft = { place, before: "", text: "=B3", keyboard: "numbers" };
    const html = strip(total, { draft });
    expect(html).toContain(">=B3</textarea>");
    expect(html).toMatch(/inputmode="decimal"/i);
    expect(html).toContain('aria-label="Formula signs"');
    expect(html).toContain('aria-label="Next row"');
    expect(html).toContain('aria-label="Discard what you wrote"');
    expect(html).not.toContain('aria-label="Tools"');
  });

  it("only reads when the spreadsheet is locked", () => {
    expect(strip(total, { locked: true })).not.toContain("<textarea");
    expect(strip(total, { locked: true })).toContain("=B3+C3");
  });

  it("adds up several cells", () => {
    const totals = { filled: 3, numbers: { count: 3, sum: "30", average: "10", least: "5", most: "15" } };
    const html = strip({ place, address: "B2:B4", entry: null, totals });
    expect(html).toContain("Sum 30 · Average 10");
    expect(html).not.toContain("<textarea");
    expect(strip({ place, address: "B2:B4", entry: null, totals: { filled: 1, numbers: null } })).toContain(
      "1 filled cell",
    );
  });

  it("says how many cells changed, and stays away when nothing is chosen", () => {
    expect(strip(total, { changedCount: 4 })).toContain("changed 4 cells");
    expect(strip(null)).toBe("");
  });
});
