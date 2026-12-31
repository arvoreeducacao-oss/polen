import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
import {
  liveRoomContentName,
  liveRoomSnapshot,
  writeLiveRoomChange,
  type LiveRoomSnapshot,
} from "@polen/shared/live-room";
import type { DeckHistory } from "../../slides/editor/history.ts";
import type { DocumentRoomBinding } from "./document/document-room.ts";
import { deckPeople, presenceSlideField, slidePresence, type DeckPerson } from "./presentation/deck-presence.ts";

const roomBatchMs = 40;

export type LiveRoomContent<Content> = {
  content: Content | null;
  writable: boolean;
  change: (next: Content) => void;
  changeFrom: (base: LiveRoomSnapshot, next: Content) => LiveRoomSnapshot | null;
  snapshot: () => LiveRoomSnapshot | null;
  history: DeckHistory<Content>;
  people: DeckPerson[];
  publish: (pieceId: string | null, selected: readonly string[]) => void;
};

export function ownUndo(doc: Y.Doc, origin: object): Y.UndoManager {
  return new Y.UndoManager(doc.getMap(liveRoomContentName), { trackedOrigins: new Set([origin]) });
}

export function useLiveRoomContent<Content>(
  room: DocumentRoomBinding | null,
  readContent: (snapshot: LiveRoomSnapshot | null) => Content | null,
): LiveRoomContent<Content> {
  const reader = useRef(readContent);
  useLayoutEffect(() => {
    reader.current = readContent;
  });
  const doc = room?.doc ?? null;
  const writable = room?.canWrite ?? false;
  const origin = useRef({});
  const shown = useRef<LiveRoomSnapshot | null>(null);
  const [content, setContent] = useState<Content | null>(null);
  const [stacks, setStacks] = useState({ canUndo: false, canRedo: false });
  const [undoManager, setUndoManager] = useState<Y.UndoManager | null>(null);
  const awareness = room?.awareness ?? null;
  const personId = room?.user.personId ?? null;
  const [people, setPeople] = useState<DeckPerson[]>([]);
  const published = useRef<string | null>(null);

  useEffect(() => {
    if (!awareness || !doc || personId === null) {
      setPeople([]);
      return;
    }
    const refresh = () => setPeople(deckPeople(awareness.getStates(), { clientId: doc.clientID, personId }));
    refresh();
    awareness.on("change", refresh);
    return () => {
      awareness.off("change", refresh);
      published.current = null;
      awareness.setLocalStateField(presenceSlideField, null);
    };
  }, [awareness, doc, personId]);

  const publish = useCallback(
    (pieceId: string | null, selected: readonly string[]) => {
      if (!awareness) return;
      const presence = pieceId ? slidePresence(pieceId, selected) : null;
      const key = JSON.stringify(presence);
      if (key === published.current) return;
      published.current = key;
      awareness.setLocalStateField(presenceSlideField, presence);
    },
    [awareness],
  );

  useEffect(() => {
    if (!doc) {
      shown.current = null;
      setContent(null);
      return;
    }
    const read = () => {
      const snapshot = liveRoomSnapshot(doc);
      const next = reader.current(snapshot);
      if (!snapshot || !next) return;
      shown.current = snapshot;
      setContent(next);
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onUpdate = (_update: Uint8Array, updateOrigin: unknown) => {
      if (updateOrigin === origin.current || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        read();
      }, roomBatchMs);
    };
    read();
    doc.on("update", onUpdate);
    return () => {
      doc.off("update", onUpdate);
      if (timer) clearTimeout(timer);
    };
  }, [doc]);

  useEffect(() => {
    if (!doc) {
      setUndoManager(null);
      return;
    }
    const manager = ownUndo(doc, origin.current);
    setUndoManager(manager);
    return () => manager.destroy();
  }, [doc]);

  useEffect(() => {
    if (!undoManager) {
      setStacks({ canUndo: false, canRedo: false });
      return;
    }
    const refresh = () =>
      setStacks({ canUndo: undoManager.undoStack.length > 0, canRedo: undoManager.redoStack.length > 0 });
    undoManager.on("stack-item-added", refresh);
    undoManager.on("stack-item-popped", refresh);
    undoManager.on("stack-cleared", refresh);
    refresh();
    return () => {
      undoManager.off("stack-item-added", refresh);
      undoManager.off("stack-item-popped", refresh);
      undoManager.off("stack-cleared", refresh);
    };
  }, [undoManager]);

  const change = useCallback(
    (next: Content) => {
      if (!doc || !writable) return;
      const base = shown.current ?? liveRoomSnapshot(doc);
      if (!base) return;
      const written = writeLiveRoomChange(doc, base, next as object, origin.current);
      if (!written) return;
      shown.current = written;
      setContent(next);
    },
    [doc, writable],
  );

  const changeFrom = useCallback(
    (base: LiveRoomSnapshot, next: Content) => {
      if (!doc || !writable) return null;
      const written = writeLiveRoomChange(doc, base, next as object, origin.current);
      if (!written) return null;
      const merged = liveRoomSnapshot(doc);
      const read = reader.current(merged);
      if (merged && read) {
        shown.current = merged;
        setContent(read);
      }
      return written;
    },
    [doc, writable],
  );

  const snapshot = useCallback(() => shown.current, []);

  const undo = useCallback(() => {
    if (writable) undoManager?.undo();
  }, [undoManager, writable]);

  const redo = useCallback(() => {
    if (writable) undoManager?.redo();
  }, [undoManager, writable]);

  const history = useMemo(
    () => ({ apply: change, undo, redo, canUndo: writable && stacks.canUndo, canRedo: writable && stacks.canRedo }),
    [change, undo, redo, writable, stacks],
  );

  return { content, writable, change, changeFrom, snapshot, history, people, publish };
}
