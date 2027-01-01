import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { useEffect, useState } from "react";
import type { DocumentBlockEditor } from "./document-tools.ts";

const settleMs = 120;

export function useDocumentReading<Found>(
  editor: DocumentBlockEditor,
  read: (doc: ProseMirrorNode) => Found,
  same: (one: Found, other: Found) => boolean,
): Found {
  const [found, setFound] = useState(() => read(editor.prosemirrorState.doc));
  useEffect(() => {
    let waiting: ReturnType<typeof setTimeout> | null = null;
    const look = () => {
      waiting = null;
      const now = read(editor.prosemirrorState.doc);
      setFound((before) => (same(before, now) ? before : now));
    };
    look();
    const stop = editor.onChange(() => {
      waiting ??= setTimeout(look, settleMs);
    });
    return () => {
      stop();
      if (waiting) clearTimeout(waiting);
    };
  }, [editor, read, same]);
  return found;
}
