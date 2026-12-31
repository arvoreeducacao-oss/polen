import { describe, expect, it } from "vitest";
import { checkCell, dateCell, imageCell, optionCell, type DocumentInline, type DocumentTable } from "@polen/shared";
import {
  defaultCondition,
  documentViewKey,
  emptyGroupKey,
  emptyTableView,
  groupableColumns,
  groupByColumn,
  liveConditions,
  liveGroupBy,
  parseDocumentView,
  rowGroups,
  rowsShown,
  storedDocumentView,
  toggledGroup,
  withRows,
  type TableView,
} from "./table-view.ts";

const text = (value: string): DocumentInline[] => [{ type: "text", text: value, styles: {} }];
const person = (personId: string, name: string): DocumentInline[] => [
  { type: "mention", props: { personId, name, variant: "person" } },
];
const doing = { id: "doing", label: "Doing", color: "honey" as const };
const fresh = { id: "fresh", label: "New", color: "sky" as const };

const points: DocumentTable = {
  type: "tableContent",
  headerRows: 1,
  columns: [
    { type: "text" },
    { type: "option", options: [doing, fresh] },
    { type: "person" },
    { type: "date" },
    { type: "checkbox" },
    { type: "number" },
  ],
  rows: [
    { cells: [text("Point"), text("Situation"), text("Owner"), text("Due"), text("Done"), text("Votes")] },
    {
      cells: [
        text("Search ignores typos"),
        optionCell(doing),
        person("p-rafa", "Rafa Nunes"),
        dateCell("2026-12-18"),
        checkCell(false),
        text("3"),
      ],
    },
    {
      cells: [
        [{ type: "text", text: "Ask ", styles: {} }, ...person("p-lia", "Lia Torres")],
        optionCell(fresh),
        [],
        dateCell("2026-12-10"),
        checkCell(true),
        text("8"),
      ],
    },
    { cells: [text("Shelf mixes books"), [], person("p-lia", "Lia Torres"), [], checkCell(false), []] },
  ],
};

function view(conditions: TableView["conditions"], onlyMine = false): TableView {
  return { ...emptyTableView, conditions, onlyMine };
}

describe("rowsShown", () => {
  it("shows every row without a filter", () => {
    expect(rowsShown(points, emptyTableView, null)).toEqual({ shown: [1, 2, 3], hidden: [], total: 3 });
  });

  it("keeps the rows where every condition holds", () => {
    const shown = rowsShown(
      points,
      view([
        { column: 2, columnName: "Owner", operator: "isNot", value: "p-rafa" },
        { column: 4, columnName: "Done", operator: "is", value: "no" },
      ]),
      null,
    );
    expect(shown.shown).toEqual([3]);
    expect(shown.hidden).toEqual([1, 2]);
  });

  it("matches options, empty cells, dates, numbers and text", () => {
    const only = (condition: TableView["conditions"][number]) => rowsShown(points, view([condition]), null).shown;
    expect(only({ column: 1, columnName: "Situation", operator: "is", value: "doing" })).toEqual([1]);
    expect(only({ column: 1, columnName: "Situation", operator: "empty", value: "" })).toEqual([3]);
    expect(only({ column: 3, columnName: "Due", operator: "before", value: "2026-12-15" })).toEqual([2]);
    expect(only({ column: 5, columnName: "Votes", operator: "greater", value: "5" })).toEqual([2]);
    expect(only({ column: 0, columnName: "Point", operator: "contains", value: "SEARCH" })).toEqual([1]);
    expect(only({ column: 0, columnName: "Point", operator: "notContains", value: "search" })).toEqual([2, 3]);
  });

  it("tells the rows with an image from the rows without one", () => {
    const shots: DocumentTable = {
      type: "tableContent",
      headerRows: 1,
      columns: [{ type: "text" }, { type: "image" }],
      rows: [
        { cells: [text("Point"), text("Print")] },
        { cells: [text("Banner"), imageCell("file_0123456789abcdef", "banner.png")] },
        { cells: [text("Menu"), text("menu.png")] },
      ],
    };
    const only = (operator: "empty" | "notEmpty") =>
      rowsShown(shots, view([{ column: 1, columnName: "Print", operator, value: "" }]), null).shown;
    expect(only("notEmpty")).toEqual([1]);
    expect(only("empty")).toEqual([2]);
    expect(defaultCondition(shots, 1).operator).toBe("empty");
  });

  it("ignores a condition that has no value yet", () => {
    expect(rowsShown(points, view([defaultCondition(points, 2)]), null).shown).toEqual([1, 2, 3]);
  });

  it("shows only the rows that mention the person, in any column, and ignores it with nobody signed in", () => {
    expect(rowsShown(points, view([], true), "p-lia").shown).toEqual([2, 3]);
    expect(rowsShown(points, view([], true), null).shown).toEqual([1, 2, 3]);
  });

  it("drops a condition whose column was renamed or removed", () => {
    const stale = view([
      { column: 2, columnName: "Owner", operator: "is", value: "p-rafa" },
      { column: 2, columnName: "Raised by", operator: "is", value: "p-rafa" },
      { column: 9, columnName: "Gone", operator: "empty", value: "" },
    ]);
    expect(liveConditions(points, stale)).toHaveLength(1);
  });
});

describe("withRows", () => {
  it("keeps the header and the rows asked for", () => {
    expect(withRows(points, [2]).rows).toEqual([points.rows[0], points.rows[2]]);
  });
});

describe("the stored view", () => {
  it("is kept per person and per document", () => {
    expect(documentViewKey("p-lia", "art_1")).not.toBe(documentViewKey("p-rafa", "art_1"));
    expect(documentViewKey(null, "art_1")).not.toBe(documentViewKey(null, "art_2"));
  });

  it("reads back what it stored and drops tables without a filter", () => {
    const filtered = view([{ column: 4, columnName: "Done", operator: "is", value: "no" }], true);
    const raw = storedDocumentView({ b1: filtered, b2: emptyTableView });
    expect(parseDocumentView(raw)).toEqual({ b1: filtered });
    expect(storedDocumentView({ b2: emptyTableView })).toBeNull();
  });

  it("keeps a table that is only grouped, and reads an older view without grouping", () => {
    const grouped = { ...emptyTableView, groupBy: groupByColumn(points, 1), collapsed: ["doing"] };
    expect(parseDocumentView(storedDocumentView({ b1: grouped }))).toEqual({ b1: grouped });
    expect(parseDocumentView(JSON.stringify({ b1: { conditions: [], onlyMine: true } }))).toEqual({
      b1: { ...emptyTableView, onlyMine: true },
    });
  });

  it("refuses anything that is not a view", () => {
    expect(parseDocumentView("not json")).toEqual({});
    expect(parseDocumentView(JSON.stringify({ b1: { conditions: [], onlyMine: "yes" } }))).toEqual({});
  });
});

describe("grouping", () => {
  it("groups only by option columns, and drops a group whose column changed", () => {
    expect(groupableColumns(points)).toEqual([1]);
    const grouped = { ...emptyTableView, groupBy: groupByColumn(points, 1) };
    expect(liveGroupBy(points, grouped)).toEqual({ column: 1, columnName: "Situation" });
    expect(liveGroupBy(points, { ...grouped, groupBy: { column: 1, columnName: "Status" } })).toBeNull();
    expect(liveGroupBy(points, { ...grouped, groupBy: { column: 2, columnName: "Owner" } })).toBeNull();
  });

  it("does not group a table with merged cells", () => {
    const merged: DocumentTable = {
      ...points,
      rows: [
        ...points.rows,
        {
          cells: [{ type: "tableCell", props: { colspan: 2 }, content: text("Notes") }, [], [], [], []],
        },
      ],
    };
    expect(groupableColumns(merged)).toEqual([]);
  });

  it("lists every option in its order, with the rows shown, and the rows without a value last", () => {
    const groups = rowGroups(points, groupByColumn(points, 1), [1, 2, 3], ["fresh"]);
    expect(groups.map((group) => [group.key, group.shown, group.collapsed])).toEqual([
      ["doing", [1], false],
      ["fresh", [2], true],
      [emptyGroupKey, [3], false],
    ]);
    expect(rowGroups(points, groupByColumn(points, 1), [1], []).map((group) => group.key)).toEqual(["doing", "fresh"]);
  });

  it("opens and closes a group", () => {
    const closed = toggledGroup(emptyTableView, "doing");
    expect(closed.collapsed).toEqual(["doing"]);
    expect(toggledGroup(closed, "doing").collapsed).toEqual([]);
  });
});
