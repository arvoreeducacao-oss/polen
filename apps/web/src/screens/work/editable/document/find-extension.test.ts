import { BlockNoteEditor } from "@blocknote/core";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import type { DocumentBlock } from "@polen/shared";
import { documentSchema } from "./document-schema.ts";
import { toEditorBlocks } from "./editor-blocks.ts";
import {
  findPlugin,
  findStateOf,
  hideRows,
  replaceCurrent,
  replaceEvery,
  searchFor,
  stepFound,
  stopFinding,
} from "./find-extension.ts";

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const paragraph = (id: string, ...content: unknown[]) => ({ id, type: "paragraph", props: {}, content, children: [] });
const asStored = (value: string) => value;

function stateOf(...blocks: unknown[]): EditorState {
  const editor = BlockNoteEditor.create({
    schema: documentSchema,
    initialContent: toEditorBlocks(blocks as DocumentBlock[]),
  });
  return EditorState.create({ doc: editor.prosemirrorState.doc, plugins: [findPlugin] });
}

function after(state: EditorState, tr: Transaction | null): EditorState {
  if (!tr) throw new Error("nothing to do");
  return state.apply(tr);
}

const find = (state: EditorState, wanted: string, from = 0) =>
  after(state, searchFor(state, { text: wanted, matchCase: false }, from, asStored));
const lines = (state: EditorState) => {
  const all: string[] = [];
  state.doc.descendants((node) => {
    if (node.isTextblock) all.push(node.textContent);
    return !node.isTextblock;
  });
  return all;
};
const place = (state: EditorState) => {
  const { found, current } = findStateOf(state);
  return `${current + 1}/${found.length}`;
};

describe("walking through the results", () => {
  it("starts at the first result after the cursor and goes around", () => {
    const state = stateOf(paragraph("one", text("plan")), paragraph("two", text("plan plan")));
    const second = findStateOf(find(state, "plan")).found[1]?.from ?? 0;
    let now = find(state, "plan", second);
    expect(place(now)).toBe("2/3");
    now = after(now, stepFound(now, 1));
    now = after(now, stepFound(now, 1));
    expect(place(now)).toBe("1/3");
    now = after(now, stepFound(now, -1));
    expect(place(now)).toBe("3/3");
    expect(stepFound(find(state, "nothing"), 1)).toBeNull();
  });

  it("stays on the same result when someone writes above it", () => {
    const state = stateOf(paragraph("one", text("intro")), paragraph("two", text("plan plan")));
    let now = find(state, "plan");
    now = after(now, stepFound(now, 1));
    now = now.apply(now.tr.insertText("plan ", 3));
    expect(lines(now)[0]).toContain("plan");
    expect(place(now)).toBe("3/3");
  });

  it("stays on the same result when the same words are written before it in the paragraph", () => {
    const now = find(stateOf(paragraph("one", text("the plan and the plan"))), "plan", 10);
    expect(place(now)).toBe("2/2");
    const typed = now.apply(now.tr.insertText("a plan, ", 3));
    expect(place(typed)).toBe("3/3");
    const received = now.apply(now.tr.replaceWith(0, now.doc.content.size, typed.doc.content));
    expect(place(received)).toBe("3/3");
  });

  it("has a current result again when undo brings the results back", () => {
    const state = stateOf(paragraph("one", text("plan plan")));
    const searching = find(state, "plan");
    const replaced = after(searching, replaceEvery(searching, "brief")?.tr ?? null);
    expect(place(replaced)).toBe("0/0");
    const end = replaced.doc.content.size;
    expect(place(replaced.apply(replaced.tr.replaceWith(0, end, searching.doc.content)))).toBe("1/2");
  });

  it("selects the result when the search closes, and forgets the marks", () => {
    const now = find(stateOf(paragraph("one", text("the plan"))), "plan");
    const closed = now.apply(stopFinding(now, true));
    expect(closed.doc.textBetween(closed.selection.from, closed.selection.to)).toBe("plan");
    expect(findStateOf(closed).found).toEqual([]);
  });

  it("keeps the hidden rows for the next search", () => {
    const state = stateOf(paragraph("one", text("plan")));
    const hidden = new Map([["tasks", new Set([1])]]);
    const now = find(after(state, hideRows(state, hidden)), "plan");
    expect(findStateOf(now.apply(stopFinding(now, false))).hidden).toBe(hidden);
  });
});

describe("replacing", () => {
  it("replaces one result, keeps its style and goes to the next one", () => {
    const state = stateOf(paragraph("one", text("a "), text("plan", { bold: true }), text(" and a plan")));
    let now = find(state, "plan");
    now = after(now, replaceCurrent(now, "planning"));
    expect(lines(now)[0]).toBe("a planning and a plan");
    expect(place(now)).toBe("2/2");
    const bold: string[] = [];
    now.doc.descendants((node) => {
      if (node.isText && node.marks.some((mark) => mark.type.name === "bold")) bold.push(node.text ?? "");
    });
    expect(bold).toEqual(["planning"]);
  });

  it("replaces every result in one change, and an empty text takes them out", () => {
    const state = find(stateOf(paragraph("one", text("plan, plan")), paragraph("two", text("plan"))), "plan");
    const done = replaceEvery(state, "brief");
    expect(done).toMatchObject({ replaced: 3, kept: 0 });
    expect(lines(after(state, done?.tr ?? null)).slice(0, 2)).toEqual(["brief, brief", "brief"]);
    expect(lines(after(state, replaceEvery(state, "")?.tr ?? null))[0]).toBe(", ");
    expect(replaceEvery(find(state, "nothing"), "x")).toBeNull();
  });

  it("leaves a mention as it is and says how many stayed", () => {
    const mention = { type: "mention", props: { personId: "p1", name: "Ana", variant: "" } };
    const state = find(stateOf(paragraph("one", mention, text(" and Ana"))), "ana");
    expect(replaceCurrent(state, "Bia")).toBeNull();
    const done = replaceEvery(state, "Bia");
    expect(done).toMatchObject({ replaced: 1, kept: 1 });
    const now = after(state, done?.tr ?? null);
    expect(lines(now)[0]).toBe(" and Bia");
    expect(now.doc.nodeAt(3)?.type.name).toBe("mention");
  });
});
