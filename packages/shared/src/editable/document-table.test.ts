import { describe, expect, it } from "vitest";
import type { DocumentInline, DocumentTable } from "./document.ts";
import {
  alignColumns,
  carryRowIds,
  cellChecked,
  cellDate,
  cellOptionId,
  checkCell,
  columnCheckCount,
  columnSum,
  normalizeTypedTable,
  parseCellDate,
  columnOptionUse,
  columnTypeOf,
  hasTypedColumns,
  matchOptionCells,
  optionCell,
  retypeColumn,
  rowIdAt,
  rowIdShape,
  rowIndexOf,
  setColumnOptions,
} from "./document-table.ts";

const text = (value: string): DocumentInline[] => (value ? [{ type: "text", text: value, styles: {} }] : []);

function table(rows: (string | DocumentInline[])[][], columns?: DocumentTable["columns"]): DocumentTable {
  return {
    type: "tableContent",
    headerRows: 1,
    rows: rows.map((row) => ({
      cells: row.map((cell) => ({ type: "tableCell" as const, content: typeof cell === "string" ? text(cell) : cell })),
    })),
    ...(columns ? { columns } : {}),
  };
}

const cell = (from: DocumentTable, row: number, column: number) => {
  const found = from.rows[row]?.cells[column];
  return found && !Array.isArray(found) ? found.content : found;
};

describe("id columns", () => {
  const ids = (from: DocumentTable, column = 0) =>
    from.rows.slice(1).map((row) => {
      const found = row.cells[column];
      const content = Array.isArray(found) ? found : (found?.content ?? []);
      return content.map((inline) => (inline.type === "text" ? inline.text : "")).join("");
    });

  it("keeps the numbers a column already has, fills the empty ones after the highest, and remembers the next", () => {
    const items = table([
      ["#", "Item"],
      ["02", "Margins"],
      ["", "Shared reading"],
      ["05", "Sounds"],
      ["x", "Shelf"],
    ]);
    const typed = retypeColumn(items, 0, "id");
    expect(ids(typed)).toEqual(["2", "6", "5", "7"]);
    expect(typed.columns?.[0]).toMatchObject({ type: "id", next: 8, header: "#" });
    expect(columnTypeOf(typed, 0)).toBe("id");
  });

  it("gives a repeated number a new one when the column is made, and numbers a new row with the next", () => {
    const typed = retypeColumn(table([["#"], ["3"], ["3"], ["1"]]), 0, "id");
    expect(ids(typed)).toEqual(["3", "4", "1"]);
    const added = { ...typed, rows: [...typed.rows, { cells: [{ type: "tableCell" as const, content: [] }] }] };
    expect(ids(normalizeTypedTable(added))).toEqual(["3", "4", "1", "5"]);
  });

  it("never gives back the number of a row that was removed", () => {
    const typed = retypeColumn(table([["#"], [""], [""], [""]]), 0, "id");
    expect(ids(typed)).toEqual(["1", "2", "3"]);
    const removed = { ...typed, rows: typed.rows.slice(0, 3) };
    const added = { ...removed, rows: [...removed.rows, { cells: [{ type: "tableCell" as const, content: [] }] }] };
    expect(ids(normalizeTypedTable(added))).toEqual(["1", "2", "4"]);
  });

  it("leaves repeats alone while editing live, and renumbers them when asked", () => {
    const typed = retypeColumn(table([["#"], ["1"], ["2"]]), 0, "id");
    const repeated = {
      ...typed,
      rows: [...typed.rows, { cells: [{ type: "tableCell" as const, content: text("2") }] }],
    };
    expect(ids(normalizeTypedTable(repeated))).toEqual(["1", "2", "2"]);
    expect(ids(normalizeTypedTable(repeated, { renumberRepeatedIds: true }))).toEqual(["1", "2", "3"]);
  });

  it("collapses a number that two screens wrote into the same cell, and keeps the next numeric", () => {
    const base = retypeColumn(table([["#"], ["1"], ["2"], ["3"]]), 0, "id");
    const glued = {
      ...base,
      columns: [{ ...base.columns?.[0], type: "id" as const, next: 4 }],
      rows: base.rows.map((row, index) =>
        index === 3 ? { ...row, cells: [{ type: "tableCell" as const, content: text("33") }] } : row,
      ),
    };
    const settled = normalizeTypedTable(glued);
    expect(ids(settled)).toEqual(["1", "2", "3"]);
    expect(settled.columns?.[0]).toMatchObject({ next: 4 });
    const repeatedRow = {
      ...glued,
      rows: glued.rows.map((row, index) =>
        index === 3 ? { cells: [{ type: "tableCell" as const, content: text("9090") }] } : row,
      ),
    };
    const wide = { ...repeatedRow, columns: [{ type: "id" as const, next: 120 }] };
    const wideRows = [...wide.rows, { cells: [{ type: "tableCell" as const, content: [] }] }];
    expect(ids(normalizeTypedTable({ ...wide, rows: wideRows }))).toEqual(["1", "2", "90", "120"]);
  });

  it("reads a next counter that came back as a string", () => {
    const base = retypeColumn(table([["#"], ["1"], ["2"]]), 0, "id");
    const stringy = {
      ...base,
      columns: [{ type: "id" as const, next: "40" as unknown as number }],
      rows: [...base.rows, { cells: [{ type: "tableCell" as const, content: [] }] }],
    };
    expect(ids(normalizeTypedTable(stringy))).toEqual(["1", "2", "40"]);
    expect(normalizeTypedTable(stringy).columns?.[0]).toMatchObject({ next: 41 });
  });

  it("keeps a string counter at the nine-digit limit", () => {
    const base = retypeColumn(table([["#"], ["1"]]), 0, "id");
    const stringy = {
      ...base,
      columns: [{ type: "id" as const, next: "1000000000" as unknown as number }],
      rows: [...base.rows, { cells: [{ type: "tableCell" as const, content: [] }] }],
    };
    expect(ids(normalizeTypedTable(stringy))).toEqual(["1", ""]);
    expect(normalizeTypedTable(stringy).columns?.[0]).toMatchObject({ next: 1_000_000_000 });
  });

  it("leaves a row empty rather than repeat a number once the numbers run out", () => {
    const full = retypeColumn(table([["#"], ["999999998"], [""], [""]]), 0, "id");
    expect(ids(full)).toEqual(["999999998", "999999999", ""]);
    expect(full.columns?.[0]).toMatchObject({ next: 1_000_000_000 });
  });
});

describe("typed table columns", () => {
  it("turns a text column into options, one per distinct label, and back", () => {
    const tasks = table([
      ["Task", "Status"],
      ["Ship the invoice", "Done"],
      ["Call Northwind", "doing"],
      ["Renew the lease", "done"],
      ["Book the room", ""],
    ]);
    const typed = retypeColumn(tasks, 1, "option");
    const options = typed.columns?.[1]?.options ?? [];
    expect(options.map((option) => option.label)).toEqual(["Done", "doing"]);
    expect(new Set(options.map((option) => option.color)).size).toBe(2);
    expect(cellOptionId(cell(typed, 3, 1) ?? [])).toBe(options[0]?.id);
    expect(cell(typed, 4, 1)).toEqual([]);
    expect(typed.columns?.[1]).toMatchObject({ type: "option", header: "Status" });
    expect(hasTypedColumns(typed)).toBe(true);

    const plain = retypeColumn(typed, 1, "text");
    expect(cell(plain, 1, 1)).toEqual(text("Done"));
    expect(hasTypedColumns(plain)).toBe(false);
  });

  it("empties the cells of a deleted option and renames the cells of a renamed one", () => {
    const typed = retypeColumn(
      table([
        ["Task", "Status"],
        ["Ship the invoice", "Done"],
        ["Call Northwind", "Doing"],
      ]),
      1,
      "option",
    );
    const [done, doing] = typed.columns?.[1]?.options ?? [];
    if (!done || !doing) throw new Error("expected two options");
    const next = setColumnOptions(typed, 1, [{ ...doing, label: "In progress" }]);
    expect(cell(next, 1, 1)).toEqual([]);
    expect(cell(next, 2, 1)).toEqual(optionCell({ ...doing, label: "In progress" }));
    expect(columnOptionUse(next, 1)).toEqual(new Map([[doing.id, 1]]));
  });

  it("turns people back into their names when a person column becomes text", () => {
    const owners = table(
      [["Owner"], [[{ type: "mention", props: { personId: "person_01", name: "Ana Lima", variant: "person" } }]]],
      [{ type: "person", header: "Owner" }],
    );
    expect(cell(retypeColumn(owners, 0, "text"), 1, 0)).toEqual([{ type: "text", text: "Ana Lima", styles: {} }]);
  });

  it("keeps each column's type with its header when columns move", () => {
    const typed = table(
      [
        ["Status", "Owner", "Task"],
        ["", "", "Ship"],
      ],
      [
        { type: "text", header: "Task" },
        { type: "option", header: "Status", options: [] },
        { type: "person", header: "Owner" },
      ],
    );
    const aligned = alignColumns(typed);
    expect(aligned.columns?.map((column) => column.type)).toEqual(["option", "person", "text"]);
    expect(columnTypeOf(aligned, 1)).toBe("person");
  });

  it("matches option labels written as text and reports the unknown ones", () => {
    const options = [{ id: "opt0done", label: "Done", color: "water" as const }];
    const written = table(
      [
        ["Task", "Status"],
        ["Ship", "done"],
        ["Call", "Blocked"],
      ],
      [
        { type: "text", header: "Task" },
        { type: "option", header: "Status", options },
      ],
    );
    const matched = matchOptionCells(written);
    expect(cell(matched.table, 1, 1)).toEqual(optionCell(options[0] as (typeof options)[number]));
    expect(cell(matched.table, 2, 1)).toEqual(text("Blocked"));
    expect(matched.unknown).toEqual([{ column: "Status", label: "Blocked", options: ["Done"] }]);
  });

  it("matches a repeated option name to the first option with it", () => {
    const options = [
      { id: "opt0done", label: "Done", color: "water" as const },
      { id: "opt1done", label: "done", color: "ruby" as const },
    ];
    const written = table([["Status"], ["DONE"]], [{ type: "option", header: "Status", options }]);
    expect(cellOptionId(cell(matchOptionCells(written).table, 1, 0) ?? [])).toBe("opt0done");
  });

  it("reads dates, boxes and numbers from text and keeps what does not parse", () => {
    const tasks = table([
      ["Due", "Done", "Devices"],
      ["2026-12-12", "yes", "3"],
      ["16/12/2026", "", "2,5"],
      ["next week", "maybe", "a few"],
    ]);
    let typed = retypeColumn(tasks, 0, "date");
    typed = retypeColumn(typed, 1, "checkbox");
    typed = retypeColumn(typed, 2, "number");
    expect(cellDate(cell(typed, 1, 0) ?? [])).toBe("2026-12-12");
    expect(cellDate(cell(typed, 2, 0) ?? [])).toBe("2026-12-16");
    expect(cell(typed, 3, 0)).toEqual(text("next week"));
    expect(cellChecked(cell(typed, 1, 1) ?? [])).toBe(true);
    expect(cellChecked(cell(typed, 2, 1) ?? [])).toBe(false);
    expect(cell(typed, 3, 1)).toEqual(text("maybe"));
    expect(columnCheckCount(typed, 1)).toEqual({ checked: 1, total: 2 });
    expect(columnSum(typed, 2)).toBe(5.5);
    expect(
      typed.rows.slice(1).every((row) => (row.cells[2] as { props?: { textAlignment?: string } }).props?.textAlignment),
    ).toBe(true);
    expect(parseCellDate("2026-02-30")).toBeNull();
    expect(parseCellDate("0050-03-01")).toBe("0050-03-01");

    const back = retypeColumn(typed, 1, "text");
    expect(cell(back, 1, 1)).toEqual([{ type: "text", text: "\u2611", styles: {} }]);
    expect(cell(back, 2, 1)).toEqual([]);
  });

  it("gives a new empty row of a checkbox column its box", () => {
    const typed = table([["Done"], [checkCell(true)], [[]]], [{ type: "checkbox", header: "Done" }]);
    expect(cell(normalizeTypedTable(typed), 2, 0)).toEqual(checkCell(false));
  });
});

describe("row ids", () => {
  const points = () => ({
    ...table([["Point"], ["Search ignores typos"], ["Shelf mixes books"], ["Banner under the menu"]]),
    rowIds: ["head01", "row001", "row002", "row003"],
  });

  it("keeps each id with its row when the rows move", () => {
    const before = points();
    const moved = {
      ...before,
      rows: [before.rows[0], before.rows[3], before.rows[1], before.rows[2]],
    } as DocumentTable;
    expect(carryRowIds(before, moved).rowIds).toEqual(["head01", "row003", "row001", "row002"]);
  });

  it("keeps the id of a row whose text changed in place and gives a new row a new id", () => {
    const before = points();
    const edited = table([
      ["Point"],
      ["Search accepts typos now"],
      ["Shelf mixes books"],
      ["Banner under the menu"],
      ["New point"],
    ]);
    const carried = carryRowIds(before, edited).rowIds ?? [];
    expect(carried.slice(0, 4)).toEqual(["head01", "row001", "row002", "row003"]);
    expect(carried[4]).toMatch(rowIdShape);
    expect(new Set(carried).size).toBe(5);
  });

  it("drops the id of a deleted row and keeps the others", () => {
    const before = points();
    const removed = { ...before, rows: [before.rows[0], before.rows[1], before.rows[3]] } as DocumentTable;
    expect(carryRowIds(before, removed).rowIds).toEqual(["head01", "row001", "row003"]);
    expect(rowIndexOf(carryRowIds(before, removed), "row003")).toBe(2);
    expect(rowIdAt(carryRowIds(before, removed), 1)).toBe("row001");
  });

  it("reads a table saved without ids by position and keeps those ids on its first edit", () => {
    const saved = table([["Point"], ["One"], ["Two"]]);
    expect(rowIdAt(saved, 2)).toBe("r00002");
    expect(rowIdAt({ ...saved, rowIds: ["only01"] }, 1)).toBe("r00001");
    expect(carryRowIds(undefined, saved).rowIds).toEqual(["r00000", "r00001", "r00002"]);
    const swapped = { ...saved, rows: [saved.rows[0], saved.rows[2], saved.rows[1]] } as DocumentTable;
    expect(carryRowIds(saved, swapped).rowIds).toEqual(["r00000", "r00002", "r00001"]);
  });

  it("keeps the ids a new table already has", () => {
    expect(carryRowIds(undefined, points()).rowIds).toEqual(["head01", "row001", "row002", "row003"]);
  });
});
