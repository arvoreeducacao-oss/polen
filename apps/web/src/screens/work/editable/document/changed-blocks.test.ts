import { describe, expect, it } from "vitest";
import type { DocumentBlock, DocumentContent } from "@polen/shared";
import { changedDocumentBlocks } from "./changed-blocks.ts";

const paragraph = (id: string, text: string, children?: DocumentBlock[]): DocumentBlock => ({
  id,
  type: "paragraph",
  content: [{ type: "text", text, styles: {} }],
  ...(children ? { children } : {}),
});

const doc = (blocks: DocumentBlock[]): DocumentContent => ({ schemaVersion: 1, blocks });

describe("changedDocumentBlocks", () => {
  it("lists blocks whose own text changed and blocks that are new", () => {
    const before = doc([paragraph("b1", "Kickoff on Monday"), paragraph("b2", "Owner: Iara")]);
    const after = doc([
      paragraph("b1", "Kickoff on Tuesday"),
      paragraph("b2", "Owner: Iara"),
      paragraph("b3", "Budget: 12,000"),
    ]);
    expect(changedDocumentBlocks(before, after)).toEqual(["b1", "b3"]);
  });

  it("does not mark a parent when only a nested block changed", () => {
    const before = doc([paragraph("p", "Agenda", [paragraph("c", "Intro")])]);
    const after = doc([paragraph("p", "Agenda", [paragraph("c", "Intro and goals")])]);
    expect(changedDocumentBlocks(before, after)).toEqual(["c"]);
  });

  it("marks nothing when only a block was removed", () => {
    const before = doc([paragraph("b1", "Keep"), paragraph("b2", "Drop")]);
    expect(changedDocumentBlocks(before, doc([paragraph("b1", "Keep")]))).toEqual([]);
  });
});

describe("changed table cells", () => {
  const table = (status: string): DocumentBlock => ({
    id: "t1",
    type: "table",
    content: {
      type: "tableContent",
      headerRows: 1,
      rows: [
        { cells: [{ type: "tableCell", content: [{ type: "text", text: "Status", styles: {} }] }] },
        { cells: [{ type: "tableCell", content: [{ type: "text", text: status, styles: {} }] }] },
      ],
    },
  });

  it("points at the cells that changed instead of the whole table", () => {
    expect(changedDocumentBlocks(doc([table("Open")]), doc([table("Answered")]))).toEqual(["t1#1:0"]);
  });
});
