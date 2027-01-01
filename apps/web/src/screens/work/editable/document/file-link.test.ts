import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import type { DocumentBlock } from "@polen/shared";
import { drivePlaceOfLink } from "../../../drive/share-link.ts";
import { documentSchema } from "./document-schema.ts";
import { toEditorBlocks } from "./editor-blocks.ts";
import { fileLinkStyle, linkedFiles, sameFiles } from "./file-link.ts";

const here = "https://polen.northwind.example.com";
const placeOf = (href: string) => drivePlaceOfLink(href, undefined, here);

const link = (href: string, value: string) => ({
  type: "link",
  href,
  content: [{ type: "text", text: value, styles: {} }],
});
const paragraph = (id: string, ...content: unknown[]) => ({ id, type: "paragraph", props: {}, content, children: [] });

function docOf(...blocks: unknown[]) {
  return BlockNoteEditor.create({
    schema: documentSchema,
    initialContent: toEditorBlocks(blocks as DocumentBlock[]),
  }).prosemirrorState.doc;
}

describe("links to files in a document", () => {
  it("finds each file and folder once and leaves other links alone", () => {
    const doc = docOf(
      paragraph("one", link(`${here}/drive/i/file_0001`, "Plan"), link("https://elsewhere.example.com/", "Elsewhere")),
      paragraph("two", link(`${here}/drive/f/folder_0001`, "Launch"), link(`${here}/drive/i/file_0001?tab=x`, "Again")),
    );
    expect(linkedFiles(doc, placeOf)).toEqual([
      { folder: false, id: "file_0001" },
      { folder: true, id: "folder_0001" },
    ]);
  });

  it("tells when the files changed", () => {
    const plan = { folder: false, id: "file_0001" };
    expect(sameFiles([plan], [{ ...plan }])).toBe(true);
    expect(sameFiles([plan], [{ ...plan, folder: true }])).toBe(false);
    expect(sameFiles([plan], [])).toBe(false);
  });

  it("draws the icon of the kind beside the links to that file only", () => {
    const style = fileLinkStyle({ folder: true, id: "folder_0001" }, "folder", '<svg d="a&b"></svg>');
    expect(style).toContain('a[href*="/drive/f/folder_0001"]');
    expect(style).toContain("data:image/svg+xml,%3Csvg%20d%3D%22a%26b%22%3E%3C%2Fsvg%3E");
    expect(fileLinkStyle({ folder: true, id: "folder_0001" }, "folder", undefined)).toBe("");
  });
});
