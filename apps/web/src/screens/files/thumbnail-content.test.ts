import { describe, expect, it } from "vitest";
import { Design, DocumentContent } from "@polen/shared";
import { BoardScene } from "@polen/shared/board";
import { Workbook } from "@polen/shared/spreadsheet";
import {
  boardThumbnail,
  codeThumbnailLines,
  codeThumbnailLineLimit,
  designThumbnailFrame,
  designThumbnailSize,
  documentThumbnailLines,
  markdownInlineText,
  markdownThumbnailLines,
  sheetColumnsThatFit,
  sheetThumbnail,
  sheetThumbnailColumns,
  sheetThumbnailRows,
  thumbnailLineLimit,
} from "./thumbnail-content.ts";

function text(value: string) {
  return [{ type: "text" as const, text: value, styles: {} }];
}

describe("document thumbnails", () => {
  it("lists the first real lines of a document and drops a heading that repeats the title", () => {
    const content = DocumentContent.parse({
      schemaVersion: 1,
      blocks: [
        { id: "b1", type: "heading", props: { level: 1 }, content: text("Northwind onboarding") },
        { id: "b2", type: "paragraph", content: text("Welcome to   the team.") },
        { id: "b3", type: "paragraph", content: [] },
        { id: "b4", type: "divider" },
        {
          id: "b5",
          type: "bulletListItem",
          content: [
            { type: "text", text: "Read the ", styles: {} },
            { type: "link", href: "https://example.com", content: text("handbook") },
          ],
          children: [{ id: "b6", type: "checkListItem", content: text("Sign the form") }],
        },
        { id: "b7", type: "quote", content: text("Ask anything.") },
        { id: "b8", type: "codeBlock", content: text("npm install\n\nnpm start") },
        {
          id: "b9",
          type: "table",
          content: {
            type: "tableContent",
            rows: [{ cells: [text("Name"), text("Role")] }, { cells: [text("Ana"), text("Designer")] }],
          },
        },
        { id: "b10", type: "image", props: { url: "", caption: "Office map" } },
      ],
    });
    expect(documentThumbnailLines(content, "Northwind onboarding")).toEqual([
      { kind: "text", text: "Welcome to the team." },
      { kind: "item", text: "Read the handbook" },
      { kind: "item", text: "Sign the form" },
      { kind: "quote", text: "Ask anything." },
      { kind: "code", text: "npm install" },
      { kind: "code", text: "npm start" },
      { kind: "text", text: "Name · Role" },
      { kind: "text", text: "Ana · Designer" },
    ]);
  });

  it("keeps a first heading that differs from the title and stops at the line limit", () => {
    const blocks = [
      { id: "h", type: "heading", content: text("Agenda") },
      ...Array.from({ length: 40 }, (_, index) => ({
        id: `p${index}`,
        type: "paragraph",
        content: text(`Point ${index}`),
      })),
    ];
    const lines = documentThumbnailLines(DocumentContent.parse({ schemaVersion: 1, blocks }), "Weekly sync");
    expect(lines).toHaveLength(thumbnailLineLimit);
    expect(lines[0]).toEqual({ kind: "heading", text: "Agenda" });
    expect(lines[1]).toEqual({ kind: "text", text: "Point 0" });
  });
});

describe("markdown thumbnails", () => {
  it("reads headings, lists, quotes, tables and code without the markdown syntax", () => {
    const markdown = [
      "---",
      "title: Plan",
      "---",
      "# Launch plan",
      "",
      "We ship the **new pricing** page on [Monday](https://example.com).",
      "",
      "- [ ] Write the `README`",
      "1. Tell _support_",
      "> Keep it short",
      "",
      "| Step | Owner |",
      "| --- | --- |",
      "| Draft | Ana |",
      "",
      "***",
      "```ts",
      "const total = 3;",
      "```",
      "Next steps",
      "----------",
      "<!-- hidden -->",
      "Ship it.",
    ].join("\n");
    expect(markdownThumbnailLines(markdown, "Launch plan")).toEqual([
      { kind: "text", text: "We ship the new pricing page on Monday." },
      { kind: "item", text: "Write the README" },
      { kind: "item", text: "Tell support" },
      { kind: "quote", text: "Keep it short" },
      { kind: "text", text: "Step · Owner" },
      { kind: "text", text: "Draft · Ana" },
      { kind: "code", text: "const total = 3;" },
      { kind: "heading", text: "Next steps" },
      { kind: "text", text: "Ship it." },
    ]);
  });

  it("leaves snake case and arithmetic alone while removing emphasis", () => {
    expect(markdownInlineText("Set max_retry_count to 2 * 3 and *really* mean it")).toBe(
      "Set max_retry_count to 2 * 3 and really mean it",
    );
    expect(markdownInlineText("![Logo](logo.png) <b>bold</b> &amp; \\*literal\\*")).toBe("Logo bold & *literal*");
  });
});

describe("code thumbnails", () => {
  it("starts at the first line with code, expands tabs and keeps a fixed number of lines", () => {
    const code = ["", "  ", "function total(items) {", "\treturn items.length;", "}", ...Array(30).fill("x")].join(
      "\r\n",
    );
    const lines = codeThumbnailLines(code);
    expect(lines).toHaveLength(codeThumbnailLineLimit);
    expect(lines.slice(0, 3)).toEqual(["function total(items) {", "  return items.length;", "}"]);
    expect(codeThumbnailLines("\n\n")).toEqual([]);
  });
});

describe("spreadsheet thumbnails", () => {
  const workbook = Workbook.parse({
    schemaVersion: 1,
    sheets: [
      {
        id: "sheet-1",
        name: "Budget",
        cells: {
          B2: { value: "Item", style: { bold: true } },
          C2: { value: "Cost" },
          E2: { value: "Paid" },
          B3: { value: "Laptops" },
          C3: { value: 1234.5 },
          D3: { formula: "=C3*2" },
          E3: { value: true },
          B4: { value: "Chairs\nand desks" },
          C4: { formula: "=C3/2", value: 617.25 },
        },
        columns: { B: { width: 160 }, D: { hidden: true } },
        rows: { "5": { hidden: true } },
      },
      { id: "sheet-2", name: "Other", cells: { A1: { value: "ignored" } } },
    ],
  });

  it("shows the first rows and columns of the first sheet from where its values start", () => {
    const thumbnail = sheetThumbnail(workbook, (value) => value.toFixed(2));
    expect(thumbnail?.widths).toEqual([160, 88, 88, 88, 88]);
    expect(thumbnail?.rows).toHaveLength(sheetThumbnailRows);
    expect(thumbnail?.rows[0]).toEqual([
      { text: "Item", numeric: false, bold: true },
      { text: "Cost", numeric: false, bold: false },
      { text: "Paid", numeric: false, bold: false },
      { text: "", numeric: false, bold: false },
      { text: "", numeric: false, bold: false },
    ]);
    expect(thumbnail?.rows[1]?.map((cell) => cell.text)).toEqual(["Laptops", "1234.50", "TRUE", "", ""]);
    expect(thumbnail?.rows[2]?.map((cell) => cell.text)).toEqual(["Chairs and desks", "617.25", "", "", ""]);
    expect(thumbnail?.rows[1]?.[1]?.numeric).toBe(true);
    expect(thumbnail?.rows.every((row) => row.length === sheetThumbnailColumns)).toBe(true);
  });

  it("shows only the columns that fit the card, never fewer than two", () => {
    expect(sheetColumnsThatFit(5, 0)).toBe(5);
    expect(sheetColumnsThatFit(5, 260)).toBe(5);
    expect(sheetColumnsThatFit(5, 190)).toBe(4);
    expect(sheetColumnsThatFit(5, 60)).toBe(2);
    expect(sheetColumnsThatFit(1, 60)).toBe(1);
  });

  it("has nothing to show for an empty first sheet", () => {
    const empty = Workbook.parse({ schemaVersion: 1, sheets: [{ id: "sheet-1", name: "Sheet1", cells: {} }] });
    expect(sheetThumbnail(empty)).toBeNull();
  });
});

function board(elements: unknown[], background?: string) {
  return BoardScene.parse({
    schemaVersion: 1,
    type: "excalidraw",
    version: 2,
    elements,
    appState: background ? { viewBackgroundColor: background } : {},
  });
}

describe("board thumbnails", () => {
  it("draws the boxes, sticky notes, lines and text of a board inside one padded view", () => {
    const scene = board(
      [
        {
          id: "sticky",
          type: "rectangle",
          x: 0,
          y: 0,
          width: 200,
          height: 200,
          backgroundColor: "#fff1a8",
          strokeColor: "#e5d27a",
          roundness: { type: 3 },
          customData: { moss: "sticky" },
        },
        { id: "circle", type: "ellipse", x: 300, y: 0, width: 100, height: 50, backgroundColor: "transparent" },
        { id: "gone", type: "diamond", x: 5000, y: 5000, width: 10, height: 10, isDeleted: true },
        {
          id: "arrow",
          type: "arrow",
          x: 200,
          y: 100,
          points: [
            [0, 0],
            [100, -75],
          ],
          strokeStyle: "dashed",
        },
        {
          id: "label",
          type: "text",
          x: 20,
          y: 20,
          width: 160,
          height: 50,
          text: "Ideas\nfor Q3",
          fontSize: 20,
          textAlign: "center",
          containerId: "sticky",
        },
        { id: "blank", type: "text", x: 900, y: 900, width: 10, height: 10, text: "  " },
      ],
      "#fdfdfd",
    );
    const thumbnail = boardThumbnail(scene);
    expect(thumbnail?.background).toBe("#fdfdfd");
    expect(thumbnail?.marks.map((mark) => mark.id)).toEqual(["sticky", "circle", "arrow", "label"]);
    expect(thumbnail?.marks[0]).toMatchObject({
      type: "rectangle",
      fill: "#fff1a8",
      stroke: "none",
      sticky: true,
      rounded: true,
    });
    expect(thumbnail?.marks[1]).toMatchObject({ type: "ellipse", fill: "none", sticky: false });
    expect(thumbnail?.marks[2]).toMatchObject({
      type: "path",
      dashed: true,
      points: [
        [200, 100],
        [300, 25],
      ],
    });
    expect(thumbnail?.marks[3]).toMatchObject({ type: "text", lines: ["Ideas", "for Q3"], align: "center" });
    const margin = 400 * 0.06 + 8;
    expect(thumbnail?.box).toEqual({ x: -margin, y: -margin, width: 400 + margin * 2, height: 200 + margin * 2 });
  });

  it("uses a white page by default and has nothing to show for an empty board", () => {
    expect(boardThumbnail(board([{ id: "r", type: "rectangle", x: 0, y: 0, width: 10, height: 10 }]))?.background).toBe(
      "#ffffff",
    );
    expect(boardThumbnail(board([]))).toBeNull();
    expect(boardThumbnail(board([{ id: "r", type: "rectangle", x: 0, y: 0, isDeleted: true }]))).toBeNull();
  });
});

describe("design thumbnails", () => {
  const frame = (id: string, width: number, height: number) => ({
    id,
    name: id,
    device: "custom",
    x: 0,
    y: 0,
    width,
    height,
    html: "<main></main>",
  });

  it("shows the start frame, or the first frame when there is none", () => {
    const frames = [frame("f_aaaa", 375, 812), frame("f_bbbb", 1440, 900)];
    expect(designThumbnailFrame(Design.parse({ schemaVersion: 1, start: "f_bbbb", frames }))?.id).toBe("f_bbbb");
    expect(designThumbnailFrame(Design.parse({ schemaVersion: 1, frames }))?.id).toBe("f_aaaa");
  });

  it("keeps a phone or tablet frame whole and cuts a long page to its first screen", () => {
    expect(designThumbnailSize({ width: 375, height: 812 })).toEqual({ width: 375, height: 812 });
    expect(designThumbnailSize({ width: 834, height: 1194 })).toEqual({ width: 834, height: 1194 });
    expect(designThumbnailSize({ width: 1440, height: 900 })).toEqual({ width: 1440, height: 900 });
    expect(designThumbnailSize({ width: 1440, height: 3200 })).toEqual({ width: 1440, height: 900 });
    expect(designThumbnailSize({ width: 375, height: 4000 })).toEqual({ width: 375, height: 825 });
  });
});
