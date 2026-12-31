import { describe, expect, it } from "vitest";
import { editableArtifactText, parseEditableContent } from "../editable.ts";
import { documentToMarkdown } from "./document-markdown.ts";
import {
  DocumentContent,
  documentMentionIds,
  documentPlainText,
  documentSpec,
  documentWidth,
  isSafeDocumentLink,
  maxDocumentDepth,
  withDocumentWidth,
  type DocumentBlock,
} from "./document.ts";
import { brand } from "../brand.ts";
import { cellImage, imageCell } from "./document-table.ts";

const text = (value: string, styles: Record<string, boolean> = {}) => ({ type: "text" as const, text: value, styles });

const kickoff: DocumentContent = {
  schemaVersion: 1,
  blocks: [
    { id: "b1", type: "heading", props: { level: 1 }, content: [text("Q3 kickoff")] },
    {
      id: "b2",
      type: "paragraph",
      content: [
        text("Northwind starts on "),
        text("Monday", { bold: true }),
        text(", see "),
        { type: "link", href: "https://example.com/plan", content: [text("the plan")] },
        text("."),
      ],
    },
    {
      id: "b3",
      type: "bulletListItem",
      content: [text("Welcome")],
      children: [{ id: "b4", type: "checkListItem", props: { checked: true }, content: [text("Send the agenda")] }],
    },
    { id: "b5", type: "bulletListItem", content: [text("Targets")] },
    { id: "b6", type: "numberedListItem", content: [text("Hire")] },
    { id: "b7", type: "numberedListItem", content: [text("Train")] },
    { id: "b8", type: "codeBlock", props: { language: "ts" }, content: [text("const goal = 2.4;")] },
    {
      id: "b9",
      type: "table",
      content: {
        type: "tableContent",
        columnWidths: [null, 120],
        headerRows: 1,
        rows: [
          {
            cells: [
              { type: "tableCell", content: [text("Region")] },
              { type: "tableCell", content: [text("Target")] },
            ],
          },
          { cells: [[text("South")], [text("$1.2M")]] },
        ],
      },
    },
    { id: "b10", type: "divider" },
    { id: "b11", type: "quote", content: [text("Ship small, ship often.", { italic: true })] },
  ],
};

describe("documentSpec", () => {
  it("accepts what the editor stores and keeps fields it does not know", () => {
    const raw = JSON.stringify({
      ...kickoff,
      blocks: [{ ...kickoff.blocks[0], props: { level: 1, textColor: "default", isToggleable: false }, extra: 1 }],
    });
    const parsed = parseEditableContent(documentSpec, raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.content.blocks[0]).toMatchObject({ extra: 1 });
  });

  it("stores a wide page and drops the layout when the page goes back to normal", () => {
    const wide = withDocumentWidth(kickoff, "wide");
    expect(documentWidth(wide)).toBe("wide");
    expect(parseEditableContent(documentSpec, JSON.stringify(wide)).ok).toBe(true);
    expect(withDocumentWidth(wide, "normal")).toEqual(kickoff);
    expect(documentWidth(kickoff)).toBe("normal");
    const unknown = { ...kickoff, layout: { width: "huge" } };
    expect(parseEditableContent(documentSpec, JSON.stringify(unknown)).ok).toBe(false);
  });

  it("refuses links that are not http, https or mailto", () => {
    expect(isSafeDocumentLink("https://example.com")).toBe(true);
    expect(isSafeDocumentLink("mailto:ana@example.com")).toBe(true);
    expect(isSafeDocumentLink("javascript:alert(1)")).toBe(false);
    expect(isSafeDocumentLink("/relative")).toBe(false);
    const bad = {
      schemaVersion: 1,
      blocks: [{ id: "b1", type: "paragraph", content: [{ type: "link", href: "javascript:alert(1)", content: [] }] }],
    };
    expect(parseEditableContent(documentSpec, JSON.stringify(bad)).ok).toBe(false);
  });

  it("refuses images from outside Pólen and block trees nested too deep", () => {
    const image = {
      schemaVersion: 1,
      blocks: [{ id: "b1", type: "image", props: { url: "https://example.com/a.png" } }],
    };
    expect(parseEditableContent(documentSpec, JSON.stringify(image)).ok).toBe(false);
    let nested: DocumentBlock = { id: "leaf", type: "bulletListItem", content: [text("deep")] };
    for (let depth = 0; depth < maxDocumentDepth; depth += 1) {
      nested = { id: `b${depth}`, type: "bulletListItem", content: [text("level")], children: [nested] };
    }
    const deep = parseEditableContent(documentSpec, JSON.stringify({ schemaVersion: 1, blocks: [nested] }));
    expect(deep.ok).toBe(false);
    if (!deep.ok) expect(deep.message).toContain("nested up to");
  });

  it("gives search the plain text of every block, table cells included", () => {
    const plain = documentPlainText(kickoff);
    expect(plain).toContain("Q3 kickoff");
    expect(plain).toContain("Northwind starts on Monday, see the plan.");
    expect(plain).toContain("Send the agenda");
    expect(plain).toContain("South\t$1.2M");
    expect(editableArtifactText("document", JSON.stringify(kickoff))).toBe(plain);
  });
});

describe("documentToMarkdown", () => {
  it("writes the blocks as Markdown with nesting, lists, code and tables", () => {
    expect(documentToMarkdown(kickoff)).toBe(
      [
        "# Q3 kickoff",
        "",
        "Northwind starts on **Monday**, see [the plan](https://example.com/plan).",
        "",
        "- Welcome",
        "  - [x] Send the agenda",
        "- Targets",
        "",
        "1. Hire",
        "2. Train",
        "",
        "```ts",
        "const goal = 2.4;",
        "```",
        "",
        "| Region | Target |",
        "| --- | --- |",
        "| South | $1.2M |",
        "",
        "---",
        "",
        "> *Ship small, ship often.*",
        "",
      ].join("\n"),
    );
  });

  it("escapes text that would turn into Markdown", () => {
    const content: DocumentContent = {
      schemaVersion: 1,
      blocks: [
        { id: "a", type: "paragraph", content: [text("1. not a list, *not bold*, snake_case and _edge_")] },
        { id: "b", type: "paragraph", content: [text("# not a heading\n- not an item")] },
        { id: "c", type: "paragraph", content: [text(" spaced ", { bold: true }), text("`tick`", { code: true })] },
      ],
    };
    expect(documentToMarkdown(content)).toBe(
      [
        "1\\. not a list, \\*not bold\\*, snake_case and \\_edge\\_",
        "",
        "\\# not a heading\\",
        "\\- not an item",
        "",
        " **spaced** `` `tick` ``",
        "",
      ].join("\n"),
    );
  });
});

describe("images in documents", () => {
  const withImage = (url: string): DocumentContent => ({
    schemaVersion: 1,
    blocks: [
      { id: "h", type: "heading", props: { level: 1 }, content: [text("Moodboard")] },
      {
        id: "list",
        type: "bulletListItem",
        content: [text("Mood")],
        children: [{ id: "img", type: "image", props: { url, caption: "Sunset over the bay", previewWidth: 512 } }],
      },
    ],
  });

  it("shows only files Pólen stores, and an empty image while it uploads", () => {
    expect(parseEditableContent(documentSpec, JSON.stringify(withImage("moss-file:file_0123456789abcdef"))).ok).toBe(
      true,
    );
    expect(parseEditableContent(documentSpec, JSON.stringify(withImage(""))).ok).toBe(true);
    for (const url of ["https://example.com/a.png", "moss-file:../secret", "/api/files/file_0123456789abcdef"]) {
      const parsed = parseEditableContent(documentSpec, JSON.stringify(withImage(url)));
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.message).toContain(`An image can only show a file ${brand.name} stores.`);
    }
  });

  it("lists and renames the files its images point at, nested ones included", () => {
    const content = withImage("moss-file:file_0123456789abcdef");
    const files = documentSpec.files;
    expect(files?.ids(content)).toEqual(["file_0123456789abcdef"]);
    const renamed = files?.rename(content, new Map([["file_0123456789abcdef", "file_fedcba9876543210"]]));
    expect(renamed && files?.ids(renamed)).toEqual(["file_fedcba9876543210"]);
    expect(renamed?.blocks[1]?.children?.[0]?.props).toMatchObject({
      caption: "Sunset over the bay",
      previewWidth: 512,
    });
  });

  it("writes images as Markdown and finds their captions in search", () => {
    const content = withImage("moss-file:file_0123456789abcdef");
    expect(documentToMarkdown(content)).toContain("  ![Sunset over the bay](moss-file:file_0123456789abcdef)");
    expect(documentToMarkdown(content, { imageSource: (id) => `data:image/png;base64,${id}` })).toContain(
      "![Sunset over the bay](data:image/png;base64,file_0123456789abcdef)",
    );
    expect(documentToMarkdown(content, { imageSource: () => null })).toContain("  Sunset over the bay");
    expect(documentPlainText(content)).toContain("Sunset over the bay");
  });
});

describe("images in table cells", () => {
  const shot = "file_0123456789abcdef";
  const withCellImage = (fileId: string): DocumentContent => ({
    schemaVersion: 1,
    blocks: [
      {
        id: "table",
        type: "table",
        content: {
          type: "tableContent",
          headerRows: 1,
          columns: [{ type: "text" }, { type: "image" }],
          rows: [
            {
              cells: [
                { type: "tableCell", content: [text("Point")] },
                { type: "tableCell", content: [text("Print")] },
              ],
            },
            {
              cells: [
                { type: "tableCell", content: [text("Banner under the menu")] },
                { type: "tableCell", content: imageCell(fileId, "banner.png") },
              ],
            },
          ],
        },
      },
    ],
  });

  it("keeps the file id in the cell and reads it back", () => {
    const content = withCellImage(shot);
    expect(parseEditableContent(documentSpec, JSON.stringify(content)).ok).toBe(true);
    expect(imageCell(shot, "  ")).toEqual([{ type: "text", text: "image", styles: { imageFile: shot } }]);
    expect(cellImage(imageCell(shot, "banner.png"))).toEqual({ fileId: shot, name: "banner.png" });
    expect(cellImage([{ type: "text", text: "x", styles: { imageFile: "../secret" } }])).toBeNull();
  });

  it("lists, renames and writes the images of a table", () => {
    const content = withCellImage(shot);
    const files = documentSpec.files;
    expect(files?.ids(content)).toEqual([shot]);
    const renamed = files?.rename(content, new Map([[shot, "file_fedcba9876543210"]]));
    expect(renamed && files?.ids(renamed)).toEqual(["file_fedcba9876543210"]);
    expect(documentToMarkdown(content)).toContain(`| Banner under the menu | ![banner.png](moss-file:${shot}) |`);
    expect(documentToMarkdown(content, { imageSource: () => null })).toContain(
      "| Banner under the menu | banner.png |",
    );
  });
});

describe("document mentions", () => {
  const caio = { type: "mention" as const, props: { personId: "person_caio_01", name: "Caio Lemos" } };
  const doc = {
    schemaVersion: 1 as const,
    blocks: [
      { id: "b1", type: "paragraph" as const, content: [{ type: "text" as const, text: "Retest, " }, caio] },
      {
        id: "b2",
        type: "table" as const,
        content: { type: "tableContent" as const, rows: [{ cells: [[caio], [{ type: "text" as const, text: "x" }]] }] },
      },
    ],
  };

  it("accept a mention with a person id and a name, and refuse one without", () => {
    expect(DocumentContent.safeParse(doc).success).toBe(true);
    const broken = { ...doc, blocks: [{ ...doc.blocks[0], content: [{ type: "mention", props: { name: "Caio" } }] }] };
    expect(DocumentContent.safeParse(broken).success).toBe(false);
  });

  it("read as @name in plain text and in exports, and as a person link for the model", () => {
    expect(documentPlainText(doc)).toBe("Retest, @Caio Lemos\n@Caio Lemos\tx");
    expect(documentMentionIds(doc)).toEqual(["person_caio_01"]);
    expect(documentToMarkdown(doc)).toContain("Retest, @Caio Lemos");
    expect(documentToMarkdown(doc, { mentions: "link" })).toContain("Retest, [@Caio Lemos](person:person_caio_01)");
  });
});
