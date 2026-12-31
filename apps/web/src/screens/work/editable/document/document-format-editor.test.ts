import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { DocumentContent, documentStyleNames, type DocumentBlock } from "@polen/shared";
import { documentSchema, type DocumentEditorBlock } from "./document-schema.ts";
import { toEditorBlocks } from "./editor-blocks.ts";

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const cell = (value: string) => ({ type: "tableCell", content: [text(value)] });

function opened(blocks: unknown[]) {
  const content = DocumentContent.parse({ schemaVersion: 1, blocks });
  return BlockNoteEditor.create({
    schema: documentSchema,
    tables: { headers: true },
    initialContent: toEditorBlocks<DocumentEditorBlock>(content.blocks as DocumentBlock[]),
  }).document;
}

describe("every document the format accepts opens in the editor", () => {
  it("knows every style of the editor schema", () => {
    expect([...documentStyleNames].sort()).toEqual(Object.keys(documentSchema.styleSchema).sort());
  });

  it("drops styles the editor does not know and keeps the text", () => {
    const [block] = opened([{ id: "a", type: "paragraph", content: [text("Hello", { highlight: true, bold: true })] }]);
    expect(block?.content).toEqual([{ type: "text", text: "Hello", styles: { bold: true } }]);
  });

  it("opens text that carries any two styles at once, in every block that holds text", () => {
    const styleValue = (name: string) =>
      (documentSchema.styleSchema as Record<string, { propSchema: string }>)[name]?.propSchema === "boolean"
        ? true
        : "red";
    const names = [...documentStyleNames];
    const pairs = names.flatMap((first) =>
      names.map((second) => ({ [first]: styleValue(first), [second]: styleValue(second) })),
    );
    for (const type of ["paragraph", "heading", "quote", "bulletListItem", "codeBlock"]) {
      const blocks = pairs.map((styles, index) => ({ id: `block${index}`, type, content: [text("x", styles)] }));
      expect(opened(blocks)).toHaveLength(pairs.length);
    }
  });

  it("opens inline code that came in italic as code alone", () => {
    const [block] = opened([{ id: "a", type: "paragraph", content: [text("x", { italic: true, code: true })] }]);
    expect(block?.content).toEqual([{ type: "text", text: "x", styles: { code: true } }]);
  });

  it("opens a table with no rows, or with a row without cells, as an empty paragraph", () => {
    const [empty, emptyRow] = opened([
      { id: "a", type: "table", content: { type: "tableContent", rows: [] } },
      { id: "b", type: "table", content: { type: "tableContent", rows: [{ cells: [] }] } },
    ]);
    expect(empty?.type).toBe("paragraph");
    expect(emptyRow?.type).toBe("paragraph");
  });

  it("keeps the rows that have cells", () => {
    const [table] = opened([
      { id: "a", type: "table", content: { type: "tableContent", rows: [{ cells: [] }, { cells: [cell("x")] }] } },
    ]);
    expect(table?.type).toBe("table");
  });

  it("opens a divider or an image that came with text", () => {
    const [divider, image] = opened([
      { id: "a", type: "divider", content: [text("x")] },
      { id: "b", type: "image", content: [text("x")] },
    ]);
    expect(divider?.type).toBe("divider");
    expect(image?.type).toBe("image");
  });

  it("turns links and mentions inside code into plain text", () => {
    const [code] = opened([
      {
        id: "a",
        type: "codeBlock",
        content: [
          text("see "),
          { type: "link", href: "https://example.com", content: [text("here")] },
          { type: "mention", props: { personId: "person0001", name: "Ana" } },
        ],
      },
    ]);
    expect(code?.content).toEqual([{ type: "text", text: "see here@Ana", styles: {} }]);
  });

  it("opens a paragraph that holds a table as its text", () => {
    const [paragraph] = opened([
      {
        id: "a",
        type: "paragraph",
        content: { type: "tableContent", rows: [{ cells: [cell("a"), cell("b")] }, { cells: [cell("c")] }] },
      },
    ]);
    expect(paragraph?.content).toEqual([{ type: "text", text: "a | b\nc", styles: {} }]);
  });

  it("opens a table that holds text as a one cell table", () => {
    const [table] = opened([{ id: "a", type: "table", content: [text("x")] }]);
    expect(table?.type).toBe("table");
  });
});
