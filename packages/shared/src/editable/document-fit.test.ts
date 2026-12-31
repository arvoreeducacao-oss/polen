import { describe, expect, it } from "vitest";
import { DocumentContent } from "./document.ts";

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const cell = (value: string) => ({ type: "tableCell", content: [text(value)] });
const parse = (blocks: unknown[]) => DocumentContent.parse({ schemaVersion: 1, blocks }).blocks;

describe("a document is saved and read in the shape the editor opens", () => {
  it("keeps a document the editor already opens as it is", () => {
    const blocks = [
      { id: "a", type: "paragraph", content: [text("Hello", { bold: true })], children: [] },
      { id: "b", type: "table", content: { type: "tableContent", rows: [{ cells: [cell("x")] }] } },
      { id: "c", type: "codeBlock", content: [text("let a", { bold: true })] },
    ];
    expect(parse(blocks)).toEqual(blocks);
  });

  it("drops styles the editor does not know, in text, links and table cells", () => {
    const [paragraph, table] = parse([
      {
        id: "a",
        type: "paragraph",
        content: [
          text("x", { highlight: true, italic: true }),
          { type: "link", href: "https://example.com", content: [text("y", { glow: "on" })] },
        ],
      },
      { id: "b", type: "table", content: { type: "tableContent", rows: [{ cells: [[text("z", { glow: true })]] }] } },
    ]);
    expect(paragraph?.content).toEqual([
      text("x", { italic: true }),
      { type: "link", href: "https://example.com", content: [text("y")] },
    ]);
    expect(table?.content).toMatchObject({ rows: [{ cells: [[text("z")]] }] });
  });

  it("keeps inline code as code alone, since the editor refuses any other style on it", () => {
    const [paragraph, table] = parse([
      {
        id: "a",
        type: "paragraph",
        content: [
          text("x", { italic: true, code: true }),
          { type: "link", href: "https://example.com", content: [text("y", { bold: true, code: true })] },
          text("z", { italic: true, code: false }),
        ],
      },
      {
        id: "b",
        type: "table",
        content: { type: "tableContent", rows: [{ cells: [[text("w", { textColor: "red", code: true })]] }] },
      },
    ]);
    expect(paragraph?.content).toEqual([
      text("x", { code: true }),
      { type: "link", href: "https://example.com", content: [text("y", { code: true })] },
      text("z", { italic: true, code: false }),
    ]);
    expect(table?.content).toMatchObject({ rows: [{ cells: [[text("w", { code: true })]] }] });
  });

  it("drops rows without cells and keeps the ids of the rows that stay", () => {
    const [table] = parse([
      {
        id: "a",
        type: "table",
        content: { type: "tableContent", rowIds: ["row001", "row002"], rows: [{ cells: [] }, { cells: [cell("x")] }] },
      },
    ]);
    expect(table?.content).toMatchObject({ rowIds: ["row002"], rows: [{ cells: [cell("x")] }] });
  });

  it("turns a table without rows into an empty paragraph and keeps its children", () => {
    const child = { id: "b", type: "paragraph", content: [text("kept")] };
    expect(parse([{ id: "a", type: "table", content: { type: "tableContent", rows: [] }, children: [child] }])).toEqual(
      [{ id: "a", type: "paragraph", content: [], children: [child] }],
    );
  });

  it("fits blocks nested under other blocks", () => {
    const [parent] = parse([
      {
        id: "a",
        type: "bulletListItem",
        content: [text("x")],
        children: [{ id: "b", type: "divider", content: [text("y")] }],
      },
    ]);
    expect(parent?.children).toEqual([{ id: "b", type: "divider" }]);
  });
});
