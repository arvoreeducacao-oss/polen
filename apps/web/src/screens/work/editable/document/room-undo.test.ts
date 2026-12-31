import { BlockNoteEditor } from "@blocknote/core";
import type { EditorState, Plugin, Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { DocumentBlock } from "@polen/shared";
import { documentSchema } from "./document-schema.ts";
import { toEditorBlocks } from "./editor-blocks.ts";
import { resumeUndo } from "./room-undo.ts";
import { tableColumnCellsKey } from "./table-column-cells.ts";
import { rowIdAttribute, seedRowIds, tableRowIdsKey } from "./table-row-ids.ts";

function titleWithUndo() {
  const doc = new Y.Doc();
  const title = doc.getText("title");
  title.insert(0, "Launch plan");
  const manager = new Y.UndoManager(title, { captureTimeout: 0 });
  return { title, manager };
}

describe("undo in a live document", () => {
  it("takes back a deletion made after the editor was closed and opened again", () => {
    const { title, manager } = titleWithUndo();
    manager.destroy();
    resumeUndo(manager);
    title.delete(0, title.length);
    manager.undo();
    expect(title.toString()).toBe("Launch plan");
    manager.redo();
    expect(title.toString()).toBe("");
  });

  it("keeps what was done before the editor closed and records each change once", () => {
    const { title, manager } = titleWithUndo();
    title.insert(title.length, " v2");
    manager.destroy();
    resumeUndo(manager);
    resumeUndo(manager);
    title.insert(title.length, " final");
    expect(manager.undoStack).toHaveLength(2);
    manager.undo();
    manager.undo();
    expect(title.toString()).toBe("Launch plan");
  });
});

function tableState(): EditorState {
  const text = (value: string) => [{ type: "text", text: value, styles: {} }];
  const blocks = [
    {
      id: "tasks",
      type: "table",
      props: {},
      children: [],
      content: {
        type: "tableContent",
        headerRows: 1,
        rows: [{ cells: [text("Task")] }, { cells: [text("Book the room")] }],
      },
    },
  ] as unknown as DocumentBlock[];
  const editor = BlockNoteEditor.create({
    schema: documentSchema,
    tables: { headers: true },
    initialContent: toEditorBlocks(blocks),
  });
  seedRowIds(editor);
  const { extensionManager } = (editor as unknown as { _tiptapEditor: { extensionManager: { plugins: Plugin[] } } })
    ._tiptapEditor;
  const keys: unknown[] = [tableRowIdsKey, tableColumnCellsKey];
  return editor.prosemirrorState.reconfigure({
    plugins: extensionManager.plugins.filter((plugin) => keys.includes(plugin.spec.key)),
  });
}

function copyLastRow(state: EditorState): Transaction {
  let end = 0;
  let row = null;
  state.doc.descendants((node, pos) => {
    if (node.type.name !== "tableRow") return true;
    end = pos + node.nodeSize;
    row = node.type.create({ ...node.attrs, [rowIdAttribute]: null }, node.content);
    return false;
  });
  if (!row) throw new Error("no row");
  return state.tr.insert(end, row);
}

describe("automatic table changes in the history", () => {
  it("stay in the history with the person's change, so undo takes back a new row", () => {
    const state = tableState();
    const { transactions } = state.applyTransaction(copyLastRow(state));
    expect(transactions.length).toBeGreaterThan(1);
    expect(transactions.every((tr) => tr.getMeta("addToHistory") !== false)).toBe(true);
  });

  it("stay out of the history when the change that caused them is out of it", () => {
    const state = tableState();
    const { transactions } = state.applyTransaction(copyLastRow(state).setMeta("addToHistory", false));
    expect(transactions.length).toBeGreaterThan(1);
    expect(transactions.every((tr) => tr.getMeta("addToHistory") === false)).toBe(true);
  });
});
