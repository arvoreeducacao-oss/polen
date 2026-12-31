import { describe, expect, it } from "vitest";
import {
  applyDocumentOperations,
  documentOutline,
  markdownToBlocks,
  type DocumentOperation,
} from "../document-edit.ts";
import { columnOptions, columnTypeOf, rowIdAt } from "./document-table.ts";
import {
  documentCellContent,
  documentInlineText,
  isDocumentTable,
  type DocumentBlock,
  type DocumentContent,
  type DocumentTable,
} from "./document.ts";

function documentOf(markdown: string, ids: string[]): DocumentContent {
  const blocks = markdownToBlocks(markdown).map((block, index) => ({ ...block, id: ids[index] ?? block.id }));
  return { schemaVersion: 1, blocks };
}

function apply(content: DocumentContent, operations: DocumentOperation[]): DocumentContent {
  const outcome = applyDocumentOperations(content, operations);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.content;
}

function refusal(content: DocumentContent, operations: DocumentOperation[]): string {
  const outcome = applyDocumentOperations(content, operations);
  return outcome.ok ? "" : outcome.message;
}

function tableIn(content: DocumentContent): DocumentTable {
  const block = content.blocks.find((candidate) => isDocumentTable(candidate.content));
  if (!block || !isDocumentTable(block.content)) throw new Error("no table");
  return block.content;
}

function cells(table: DocumentTable): string[][] {
  return table.rows.map((row) => row.cells.map((cell) => documentInlineText(documentCellContent(cell)).trim()));
}

function tracker(): DocumentContent {
  const content = documentOf(
    "Notes\n\n| Task | Status | Owner |\n| --- | --- | --- |\n| Login | Open | Ada |\n| Reports | Done | Grace |\n| Export | Open | Lin |",
    ["intro1", "table1"],
  );
  return apply(content, [{ type: "set_column", block: "table1", column: "Status", columnType: "option" }]);
}

describe("text styles in Markdown", () => {
  it("reads underline and colors written as tags and shows them in the outline", () => {
    const content = documentOf(
      'Plain <u>under</u> <span data-color="red">red</span> <mark data-color="yellow">marked</mark> <b>kept</b>',
      ["intro1"],
    );
    const [first] = content.blocks;
    const texts = Array.isArray(first?.content) ? first.content : [];
    expect(texts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: "under", styles: { underline: true } }),
        expect.objectContaining({ text: "red", styles: { textColor: "red" } }),
        expect.objectContaining({ text: "marked", styles: { backgroundColor: "yellow" } }),
      ]),
    );
    expect(texts.map((inline) => (inline.type === "text" ? inline.text : "")).join("")).toContain("<b>kept</b>");
    const outline = documentOutline(content);
    expect(outline).toContain('<u>under</u> <span data-color="red">red</span> <mark data-color="yellow">marked</mark>');
  });

  it("keeps the styles when a block is rewritten from its outline", () => {
    const content = documentOf('Say <u>this</u> in <span data-color="blue">blue</span>', ["intro1"]);
    const line = documentOutline(content).split("\n").at(-1) ?? "";
    const markdown = line.replace(/^\[[^\]]+\] /, "");
    const rewritten = apply(content, [{ type: "replace", block: "intro1", markdown: `${markdown}!` }]);
    expect(rewritten.blocks[0]?.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: "this", styles: { underline: true } }),
        expect.objectContaining({ text: "blue", styles: { textColor: "blue" } }),
      ]),
    );
  });
});

describe("changing and moving blocks", () => {
  it("turns a block into a toggle, colors and aligns it, and keeps the toggle on replace", () => {
    const content = documentOf("Open me\n\nInside", ["toggle1", "inner1"]);
    const nested = apply(content, [
      { type: "set_block", block: "toggle1", blockType: "toggleListItem", textColor: "red", backgroundColor: "gray" },
      { type: "move", block: "inner1", into: "toggle1" },
      { type: "replace", block: "toggle1", markdown: "- Open me now" },
    ]);
    const [toggle] = nested.blocks;
    expect(toggle).toMatchObject({
      id: "toggle1",
      type: "toggleListItem",
      props: expect.objectContaining({ textColor: "red", backgroundColor: "gray" }),
    });
    expect(toggle?.children?.map((child) => child.id)).toEqual(["inner1"]);
    expect(documentOutline(nested)).toContain("{toggle color=red background=gray} - Open me now");
    const centered = apply(content, [{ type: "set_block", block: "inner1", textAlignment: "center" }]);
    expect(centered.blocks[1]?.props).toMatchObject({ textAlignment: "center" });
  });

  it("makes a heading toggle and changes its level", () => {
    const content = documentOf("## Goals", ["goals1"]);
    const changed = apply(content, [{ type: "set_block", block: "goals1", level: 3, toggle: true }]);
    expect(changed.blocks[0]?.props).toMatchObject({ level: 3, isToggleable: true });
    expect(refusal(content, [{ type: "set_block", block: "goals1", checked: true }])).toContain("checklist");
  });

  it("moves blocks before and after others, and refuses a move into itself", () => {
    const content = documentOf("One\n\nTwo\n\nThree", ["one1", "two1", "three1"]);
    const reordered = apply(content, [
      { type: "move", block: "three1", before: "one1" },
      { type: "move", block: "one1", after: "two1" },
    ]);
    expect(reordered.blocks.map((block: DocumentBlock) => block.id)).toEqual(["three1", "two1", "one1"]);
    const nested = apply(content, [{ type: "move", block: "two1", into: "one1" }]);
    expect(refusal(nested, [{ type: "move", block: "one1", into: "two1" }])).toContain("itself");
    expect(refusal(content, [{ type: "move", block: "one1", after: "two1", before: "three1" }])).toContain(
      "exactly one",
    );
  });
});

describe("changing a table's shape", () => {
  it("adds a typed column with colored options and fills it", () => {
    const content = tracker();
    const changed = apply(content, [
      {
        type: "insert_column",
        block: "table1",
        after: "Task",
        name: "Priority",
        columnType: "option",
        options: [{ name: "High", color: "ruby" }, "Low"],
      },
      { type: "set_cell", block: "table1", row: 1, column: "Priority", value: "High" },
    ]);
    const table = tableIn(changed);
    expect(cells(table)[0]).toEqual(["Task", "Priority", "Status", "Owner"]);
    expect(columnTypeOf(table, 1)).toBe("option");
    expect(columnTypeOf(table, 2)).toBe("option");
    expect(columnOptions(table, 1).map((option) => [option.label, option.color])).toEqual([
      ["High", "ruby"],
      ["Low", expect.any(String)],
    ]);
    expect(cells(table)[1]?.[1]).toBe("High");
  });

  it("makes a new column an option column when it comes with options", () => {
    const table = tableIn(
      apply(tracker(), [{ type: "insert_column", block: "table1", name: "Size", options: ["S", "M"] }]),
    );
    expect(columnTypeOf(table, 3)).toBe("option");
    expect(columnOptions(table, 3).map((option) => option.label)).toEqual(["S", "M"]);
  });

  it("moves and removes columns with their type", () => {
    const content = tracker();
    const moved = apply(content, [{ type: "move_column", block: "table1", column: "Status", after: 0 }]);
    const table = tableIn(moved);
    expect(cells(table)[0]).toEqual(["Status", "Task", "Owner"]);
    expect(columnTypeOf(table, 0)).toBe("option");
    const last = apply(content, [{ type: "move_column", block: "table1", column: "Task", after: "Owner" }]);
    expect(cells(tableIn(last))[0]).toEqual(["Status", "Owner", "Task"]);
    const removed = apply(content, [{ type: "delete_column", block: "table1", column: "Owner" }]);
    expect(cells(tableIn(removed))).toEqual([
      ["Task", "Status"],
      ["Login", "Open"],
      ["Reports", "Done"],
      ["Export", "Open"],
    ]);
  });

  it("renames a column and an option, recolors it and sets the width", () => {
    const content = tracker();
    const changed = apply(content, [
      {
        type: "set_column",
        block: "table1",
        column: "Status",
        name: "State",
        width: 180,
        options: [{ name: "To do", renamedFrom: "Open", color: "sky" }, "Done"],
      },
    ]);
    const table = tableIn(changed);
    expect(cells(table).map((row) => row[1])).toEqual(["State", "To do", "Done", "To do"]);
    expect(columnOptions(table, 1).find((option) => option.label === "To do")?.color).toBe("sky");
    expect(table.columnWidths?.[1]).toBe(180);
    expect(refusal(content, [{ type: "set_column", block: "table1", column: "Status" }])).toContain("say what changes");
  });

  it("moves rows with their ids and turns the header column on", () => {
    const content = tracker();
    const before = tableIn(content);
    const exportId = rowIdAt(before, 3);
    const moved = apply(content, [
      { type: "move_rows", block: "table1", rows: [3], after: 0 },
      { type: "set_table", block: "table1", headerColumn: true },
    ]);
    const table = tableIn(moved);
    expect(cells(table).map((row) => row[0])).toEqual(["Task", "Export", "Login", "Reports"]);
    expect(rowIdAt(table, 1)).toBe(exportId);
    expect(table.headerCols).toBe(1);
    expect(refusal(content, [{ type: "set_table", block: "table1", headerRow: false }])).toContain("header row");
    expect(refusal(content, [{ type: "move_rows", block: "table1", rows: [9], after: 0 }])).toContain("no row 9");
  });
});

describe("merging table cells", () => {
  function plainTable(): DocumentContent {
    return documentOf(
      "Notes\n\n| Task | Status | Owner |\n| --- | --- | --- |\n| Login | Open | Ada |\n| Reports | Done | Grace |\n| Export | Open | Lin |",
      ["intro1", "table1"],
    );
  }

  it("merges a range into its first cell and splits it back", () => {
    const merged = apply(plainTable(), [
      { type: "merge_cells", block: "table1", row: 1, column: "Status", rows: 2, columns: 2 },
    ]);
    const table = tableIn(merged);
    expect(cells(table)).toEqual([
      ["Task", "Status", "Owner"],
      ["Login", "Open Ada Done Grace"],
      ["Reports"],
      ["Export", "Open", "Lin"],
    ]);
    const anchor = table.rows[1]?.cells[1];
    expect(anchor && !Array.isArray(anchor) ? anchor.props : null).toMatchObject({ colspan: 2, rowspan: 2 });
    const outline = documentOutline(merged);
    expect(outline).toContain("| Login | Open Ada Done Grace {merged rows=2 columns=2} |   |");
    expect(outline).toContain("| Reports |   |   |");

    const split = apply(merged, [{ type: "split_cells", block: "table1", row: 2, column: 3 }]);
    expect(cells(tableIn(split))).toEqual([
      ["Task", "Status", "Owner"],
      ["Login", "Open Ada Done Grace", ""],
      ["Reports", "", ""],
      ["Export", "Open", "Lin"],
    ]);
    const first = tableIn(split).rows[1]?.cells[1];
    expect(first && !Array.isArray(first) ? (first.props?.colspan ?? 1) : null).toBe(1);
  });

  it("merges header cells and refuses a range that cuts a merged cell", () => {
    const header = apply(plainTable(), [{ type: "merge_cells", block: "table1", row: 0, column: 1, columns: 2 }]);
    expect(cells(tableIn(header))[0]).toEqual(["Task Status", "Owner"]);
    const merged = apply(plainTable(), [{ type: "merge_cells", block: "table1", row: 1, column: 1, rows: 2 }]);
    expect(refusal(merged, [{ type: "merge_cells", block: "table1", row: 2, column: 1, rows: 2 }])).toContain(
      "overlap a merged cell",
    );
    expect(refusal(plainTable(), [{ type: "split_cells", block: "table1", row: 1, column: 1 }])).toContain(
      "not merged",
    );
    expect(refusal(merged, [{ type: "move_column", block: "table1", column: 1, after: 3 }])).toContain("merged cells");
  });
});
