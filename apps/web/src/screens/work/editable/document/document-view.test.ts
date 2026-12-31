import { Packer } from "docx";
import { describe, expect, it } from "vitest";
import { serializeEditableContent, type DocumentContent } from "@polen/shared";
import { exportUrlTransform } from "../../artifacts/export.ts";
import { editableKindViewFor } from "../registry.ts";
import { fromEditorBlocks, sameBlocks, toEditorBlocks } from "./editor-blocks.ts";
import { documentToDocx } from "./export-docx.ts";

const text = (value: string, styles: Record<string, boolean> = {}) => ({ type: "text" as const, text: value, styles });

const plan: DocumentContent = {
  schemaVersion: 1,
  blocks: [
    { id: "b1", type: "heading", props: { level: 1 }, content: [text("Q3 kickoff")] },
    {
      id: "b2",
      type: "paragraph",
      content: [text("Read "), { type: "link", href: "https://example.com/plan", content: [text("the plan")] }],
    },
    {
      id: "b3",
      type: "numberedListItem",
      content: [text("Hire")],
      children: [{ id: "b4", type: "checkListItem", props: { checked: false }, content: [text("Post the role")] }],
    },
    { id: "b5", type: "codeBlock", props: { language: "ts" }, content: [text("const goal = 2.4;\nship(goal);")] },
    {
      id: "b6",
      type: "table",
      content: {
        type: "tableContent",
        columnWidths: [null, 140],
        rows: [{ cells: [[text("Region")], [text("Target")]] }, { cells: [[text("South")], [text("$1.2M")]] }],
      },
    },
    { id: "b7", type: "quote", content: [text("Ship small.", { italic: true })] },
    { id: "b8", type: "divider" },
  ],
};

const context = { artifactId: "art_kickoff", title: "Q3 kickoff", theme: "light" as const };

function exporter(id: string) {
  const found = editableKindViewFor("document")?.exporters.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  return found;
}

describe("editor blocks", () => {
  it("hands the editor table widths it understands and nested children", () => {
    const [, , list, , table] = toEditorBlocks(plan.blocks) as unknown as {
      children: unknown[];
      content: { columnWidths?: unknown[] };
    }[];
    expect(list?.children).toHaveLength(1);
    expect(table?.content.columnWidths).toEqual([undefined, 140]);
  });

  it("turns an unsafe link the editor produced into plain text", () => {
    const blocks = fromEditorBlocks([
      {
        id: "x",
        type: "paragraph",
        content: [{ type: "link", href: "javascript:alert(1)", content: [text("click")] }],
        children: [],
      },
    ]);
    expect(blocks[0]?.content).toEqual([text("click")]);
  });

  it("compares blocks without caring about key order", () => {
    const left = [{ id: "a", type: "paragraph" as const, props: { textColor: "default", level: 1 } }];
    const right = [{ props: { level: 1, textColor: "default" }, type: "paragraph" as const, id: "a" }];
    expect(sameBlocks(left, right)).toBe(true);
    expect(sameBlocks(left, [{ ...right[0], id: "b" }] as typeof right)).toBe(false);
  });
});

describe("document exporters", () => {
  it("lists Word, PDF by printing and Markdown", () => {
    const entry = editableKindViewFor("document");
    expect(entry?.exporters.map(({ id, extension, delivery }) => ({ id, extension, delivery }))).toEqual([
      { id: "docx", extension: "docx", delivery: "download" },
      { id: "pdf", extension: "pdf", delivery: "print" },
      { id: "markdown", extension: "md", delivery: "download" },
    ]);
    expect(entry?.Presenter).toBeNull();
  });

  it("exports Markdown", async () => {
    const blob = await exporter("markdown").run(serializeEditableContent(plan), context);
    const markdown = await blob.text();
    expect(markdown).toContain("# Q3 kickoff");
    expect(markdown).toContain("Read [the plan](https://example.com/plan)");
    expect(markdown).toContain("1. Hire\n   - [ ] Post the role");
    expect(markdown).toContain("| South | $1.2M |");
  });

  it("builds a print page without scripts and with light colors on paper", async () => {
    const blob = await exporter("pdf").run(serializeEditableContent(plan), context);
    const page = await blob.text();
    expect(page).toContain("<title>Q3 kickoff</title>");
    expect(page).toContain("<h1>Q3 kickoff</h1>");
    expect(page).toContain("@media print");
    expect(page).toContain("default-src 'none'");
    expect(page).not.toContain("<script");
  });

  it("builds a Word file from every block kind", async () => {
    const blob = await exporter("docx").run(serializeEditableContent(plan), context);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(2000);
    expect(String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0)).toBe("PK");
  });

  it("refuses to export stored content in the wrong shape", async () => {
    await expect(exporter("markdown").run(JSON.stringify({ schemaVersion: 1, blocks: [{}] }), context)).rejects.toThrow(
      "document format",
    );
  });
});

describe("images in document exports", () => {
  const pictured: DocumentContent = {
    schemaVersion: 1,
    blocks: [
      { id: "h", type: "heading", props: { level: 1 }, content: [text("Moodboard")] },
      { id: "i", type: "image", props: { url: "moss-file:file_0123456789abcdef", caption: "Sunset over the bay" } },
    ],
  };

  it("keeps only images Pólen stores when the editor reports a block", () => {
    const [kept, dropped] = fromEditorBlocks([
      { id: "a", type: "image", props: { url: "moss-file:file_0123456789abcdef" }, children: [] },
      { id: "b", type: "image", props: { url: "https://example.com/a.png" }, children: [] },
    ]);
    expect(kept?.props?.url).toBe("moss-file:file_0123456789abcdef");
    expect(dropped?.props?.url).toBe("");
  });

  it("lets only raster data images through to the printed page", () => {
    expect(exportUrlTransform("data:image/png;base64,iVBORw0KGgo=", "src")).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(exportUrlTransform("data:image/svg+xml;base64,PHN2Zz4=", "src")).toBe("");
    expect(exportUrlTransform("data:image/png;base64,iVBORw0KGgo=", "href")).toBe("");
    expect(exportUrlTransform("javascript:alert(1)", "src")).toBe("");
  });

  it("writes the caption when an image cannot be loaded", async () => {
    const markdown = await (await exporter("markdown").run(serializeEditableContent(pictured), context)).text();
    expect(markdown).toContain("Sunset over the bay");
    expect(markdown).not.toContain("moss-file:");
  });

  it("places loaded images in the Word file, scaled to the page", async () => {
    const png = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196,
      137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 227, 85, 242, 156, 0, 0, 0, 0, 73,
      69, 78, 68, 174, 66, 96, 130,
    ]);
    const images = new Map([
      ["file_0123456789abcdef", { dataUrl: "", bytes: png, type: "png" as const, width: 1200, height: 600 }],
    ]);
    const blob = await Packer.toBlob(documentToDocx(pictured, "Moodboard", images));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const withoutImage = new Uint8Array(
      await (await Packer.toBlob(documentToDocx(pictured, "Moodboard"))).arrayBuffer(),
    );
    expect(bytes.length).toBeGreaterThan(withoutImage.length);
  });
});
