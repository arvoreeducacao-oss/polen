import { describe, expect, it } from "vitest";
import { documentBlockText, type DocumentContent } from "@polen/shared";
import "../../artifacts/tools.ts";
import { previewDocumentCreate, previewDocumentEdit } from "./document-kind.ts";

const text = (value: string) => [{ type: "text" as const, text: value, styles: {} }];

const plan: DocumentContent = {
  schemaVersion: 1,
  blocks: [
    { id: "b-title", type: "heading", props: { level: 1 }, content: text("Northwind launch plan") },
    { id: "b-dates", type: "paragraph", content: text("The beta opens on Friday.") },
    { id: "b-risks", type: "paragraph", content: text("Tablets need an update.") },
  ],
};

describe("previewDocumentCreate", () => {
  it("shows the Markdown written so far with ids that stay put as it grows", () => {
    const early = previewDocumentCreate("# Launch plan\n\nThe beta opens on Fri");
    const later = previewDocumentCreate("# Launch plan\n\nThe beta opens on Friday.\n\n## Owners\n\nIara");
    expect(early?.content.blocks.map((block) => block.id)).toEqual(["live-0", "live-1"]);
    expect(later?.content.blocks.map((block) => block.id)).toEqual(["live-0", "live-1", "live-2", "live-3"]);
    expect(early?.focus).toBe("live-1");
    expect(later?.focus).toBe("live-3");
    expect(later?.activity).toEqual({ code: "writing_section", current: 2, total: null });
  });

  it("waits for text and leaves out images that are not placed yet", () => {
    expect(previewDocumentCreate("")).toBeNull();
    expect(previewDocumentCreate(42)).toBeNull();
    const draft = previewDocumentCreate("Intro\n\n![Map](art_0123456789abcdef)\n\nNext");
    expect(draft?.content.blocks.map((block) => block.type)).toEqual(["paragraph", "paragraph"]);
    expect(draft?.activity).toEqual({ code: "writing_document", current: null, total: null });
  });
});

describe("previewDocumentEdit", () => {
  it("rewrites the block being replaced and puts the cursor on it", () => {
    const draft = previewDocumentEdit(plan, [{ type: "replace", block: "b-dates", markdown: "The beta opens on Mon" }]);
    expect(draft?.content.blocks.map((block) => block.id)).toEqual(["b-title", "b-dates", "b-risks"]);
    expect(documentBlockText(draft?.content.blocks[1] ?? plan.blocks[0]!)).toBe("The beta opens on Mon");
    expect(draft?.focus).toBe("b-dates");
  });

  it("adds new blocks with stable ids and follows the last one", () => {
    const draft = previewDocumentEdit(plan, [
      { type: "replace", block: "b-dates", markdown: "The beta opens on Monday." },
      { type: "insert_after", block: "b-dates", markdown: "Braga joins the beta.\n\nPorto too" },
    ]);
    expect(draft?.content.blocks.map((block) => block.id)).toEqual([
      "b-title",
      "b-dates",
      "live-0",
      "live-1",
      "b-risks",
    ]);
    expect(draft?.focus).toBe("live-1");
    expect(draft?.activity).toEqual({ code: "writing_section", current: 2, total: null });
  });

  it("ignores an operation that is still arriving and one that points nowhere", () => {
    expect(previewDocumentEdit(plan, [{ type: "replace", block: "b-dat" }])).toBeNull();
    const kept = previewDocumentEdit(plan, [
      { type: "replace", block: "b-dates", markdown: "Monday." },
      { type: "insert_after", block: "b-ris" },
    ]);
    expect(kept?.focus).toBe("b-dates");
    expect(previewDocumentEdit(plan, [{ type: "replace", block: "zzzz", markdown: "x" }])).toBeNull();
  });
});
