import { createExtension } from "@blocknote/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { yUndoPluginKey } from "y-prosemirror";
import type * as Y from "yjs";

export function resumeUndo(manager: Y.UndoManager): void {
  manager.trackedOrigins.add(manager);
  manager.doc.on("afterTransaction", manager.afterTransactionHandler);
  manager.doc.on("destroy", manager.destroy);
}

export const roomUndoExtension = createExtension({
  key: "roomUndo",
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey("roomUndo"),
      view: (view) => {
        const state = yUndoPluginKey.getState(view.state) as { undoManager: Y.UndoManager } | undefined;
        if (state) resumeUndo(state.undoManager);
        return {};
      },
    }),
  ],
});
