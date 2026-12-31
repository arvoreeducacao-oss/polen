import { describe, expect, it } from "vitest";
import type { DocumentBlock, DocumentTable } from "@polen/shared";
import { fromEditorBlocks, toEditorBlocks } from "./editor-blocks.ts";

const cell = (text: string) => ({ type: "tableCell" as const, content: [{ type: "text" as const, text, styles: {} }] });

const tableBlock = (columns?: DocumentTable["columns"]): DocumentBlock => ({
  id: "t1",
  type: "table",
  props: { textColor: "default" },
  content: {
    type: "tableContent",
    headerRows: 1,
    rows: [{ cells: [cell("Task"), cell("Status")] }, { cells: [cell("Ship"), cell("Done")] }],
    ...(columns ? { columns } : {}),
  },
  children: [],
});

describe("table columns between the document and the editor", () => {
  it("moves typed columns into a block prop for the editor and back into the table", () => {
    const columns = [
      { type: "text", header: "Task" },
      { type: "option", header: "Status", options: [{ id: "opt0done", label: "Done", color: "water" as const }] },
    ];
    const [editor] = toEditorBlocks<{ props: Record<string, unknown>; content: Record<string, unknown> }>([
      tableBlock(columns),
    ]);
    expect(editor?.content).not.toHaveProperty("columns");
    expect(JSON.parse(String(editor?.props.columns))).toEqual(columns);

    const [back] = fromEditorBlocks([editor]);
    expect(back?.props).toEqual({ textColor: "default" });
    expect(back?.content).toMatchObject({ columns });
  });

  it("carries the row ids of a table through the editor, typed or plain", () => {
    const columns = [
      { type: "text", header: "Task" },
      { type: "checkbox", header: "Status" },
    ];
    const block = tableBlock(columns);
    const typed = { ...block, content: { ...(block.content as DocumentTable), rowIds: ["head01", "row001"] } };
    const [editor] = toEditorBlocks<{ props: Record<string, unknown>; content: Record<string, unknown> }>([typed]);
    expect(editor?.props.rows).toBe("head01,row001");
    expect(editor?.content).not.toHaveProperty("rowIds");
    const [back] = fromEditorBlocks([editor]);
    expect(back?.props).toEqual({ textColor: "default" });
    expect(back?.content).toMatchObject({ rowIds: ["head01", "row001"] });
    const [plain] = fromEditorBlocks([{ ...editor, props: { ...editor?.props, columns: "" } }]);
    expect(plain?.content).not.toHaveProperty("columns");
    expect(plain?.content).toMatchObject({ rowIds: ["head01", "row001"] });
  });

  it("drops the column list when every column is plain text", () => {
    const [editor] = toEditorBlocks([tableBlock([{ type: "text" }, { type: "text" }])]);
    const [back] = fromEditorBlocks([editor]);
    expect(back?.content).not.toHaveProperty("columns");
  });

  it("ignores a column prop that does not parse", () => {
    const [back] = fromEditorBlocks([{ ...tableBlock(), props: { columns: "{not json" } }]);
    expect(back?.content).not.toHaveProperty("columns");
    expect(back?.props).toEqual({});
  });
});
