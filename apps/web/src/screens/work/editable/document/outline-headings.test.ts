import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import type { DocumentBlock } from "@polen/shared";
import { documentSchema } from "./document-schema.ts";
import { toEditorBlocks } from "./editor-blocks.ts";
import { fewerHeadings, headingsOf, lastAbove, sameHeadings, shownFor } from "./outline-headings.ts";

const text = (value: string) => ({ type: "text", text: value, styles: {} });
const block = (id: string, type: string, content: unknown[], props = {}, children: unknown[] = []) => ({
  id,
  type,
  props,
  content,
  children,
});
const heading = (id: string, level: number, ...content: unknown[]) => block(id, "heading", content, { level });

function docOf(...blocks: unknown[]) {
  return BlockNoteEditor.create({
    schema: documentSchema,
    initialContent: toEditorBlocks(blocks as DocumentBlock[]),
  }).prosemirrorState.doc;
}

describe("the outline of a document", () => {
  it("lists the headings in order, indented from the highest level there is", () => {
    const doc = docOf(
      heading("one", 2, text("Plan")),
      block("body", "paragraph", [text("Words")]),
      heading("two", 3, text("Dates")),
      heading("three", 2, text("Owners")),
    );
    expect(headingsOf(doc)).toEqual([
      { id: "one", depth: 0, text: "Plan" },
      { id: "two", depth: 1, text: "Dates" },
      { id: "three", depth: 0, text: "Owners" },
    ]);
  });

  it("leaves out an empty heading, keeps one inside a toggle and writes the name of a mention", () => {
    const mention = { type: "mention", props: { personId: "p1", name: "Ana Lima", variant: "" } };
    const doc = docOf(
      heading("empty", 1, text("  ")),
      block("list", "toggleListItem", [text("More")], {}, [heading("inside", 1, text("Ask "), mention)]),
    );
    expect(headingsOf(doc)).toEqual([{ id: "inside", depth: 0, text: "Ask @Ana Lima" }]);
  });

  it("is empty for a document without headings", () => {
    expect(headingsOf(docOf(block("body", "paragraph", [text("Words")])))).toEqual([]);
  });
});

describe("the same headings", () => {
  const plan = [
    { id: "one", depth: 0, text: "Plan" },
    { id: "two", depth: 1, text: "Dates" },
  ];

  it("are the same only with the same titles, levels and order", () => {
    expect(sameHeadings(plan, structuredClone(plan))).toBe(true);
    expect(sameHeadings(plan, plan.slice(0, 1))).toBe(false);
    expect(sameHeadings(plan, plan.toReversed())).toBe(false);
    expect(sameHeadings(plan, [plan[0]!, { id: "two", depth: 1, text: "Date" }])).toBe(false);
    expect(sameHeadings(plan, [plan[0]!, { id: "two", depth: 0, text: "Dates" }])).toBe(false);
  });
});

describe("the heading being read", () => {
  const tops = [-400, -20, 90, 600];
  const at = (line: number, hidden: number[] = []) =>
    lastAbove(
      tops.length,
      line,
      (index) => tops[index] ?? 0,
      (index) => !hidden.includes(index),
    );

  it("is the last one above the line, and none before the first", () => {
    expect(at(96)).toBe(2);
    expect(at(0)).toBe(1);
    expect(at(-500)).toBe(-1);
    expect(at(900)).toBe(3);
    expect(
      lastAbove(
        0,
        96,
        () => 0,
        () => true,
      ),
    ).toBe(-1);
  });

  it("is never one inside a closed toggle", () => {
    expect(at(96, [2])).toBe(1);
    expect(at(96, [1, 2])).toBe(0);
    expect(at(96, [0, 1, 2])).toBe(-1);
  });
});

describe("the short outline of a long document", () => {
  const headings = [0, 1, 2, 1, 0, 1].map((depth, index) => ({ id: `h${index}`, depth, text: `Part ${index}` }));
  const ids = (most: number) => fewerHeadings(headings, most).map((heading) => heading.id);

  it("is spread over the document when even the highest level is too long", () => {
    const many = Array.from({ length: 500 }, (_, index) => ({ id: `h${index}`, depth: 0, text: `Part ${index}` }));
    const short = fewerHeadings(many, 60);
    expect(short).toHaveLength(60);
    expect(short[0]?.id).toBe("h0");
    expect(Number(short.at(-1)?.id.slice(1))).toBeGreaterThan(480);
    expect(fewerHeadings(headings, 1)).toHaveLength(1);
  });

  it("drops the deepest levels first", () => {
    expect(ids(6)).toHaveLength(6);
    expect(ids(5)).toEqual(["h0", "h1", "h3", "h4", "h5"]);
    expect(ids(2)).toEqual(["h0", "h4"]);
  });

  it("marks the closest heading it shows above the one being read", () => {
    const short = fewerHeadings(headings, 2);
    expect(shownFor(headings, short, "h3")).toBe("h0");
    expect(shownFor(headings, short, "h5")).toBe("h4");
    expect(shownFor(headings, short, null)).toBeNull();
  });
});
