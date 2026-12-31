import { useCallback, useEffect, useRef, useState } from "react";

export type HistoryState<Content> = { past: Content[]; future: Content[] };

export type DeckHistory<Content> = {
  apply: (next: Content) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
};

const limit = 100;

export function pushHistory<Content>(state: HistoryState<Content>, current: Content): HistoryState<Content> {
  return { past: [...state.past, current].slice(-limit), future: [] };
}

export function undoHistory<Content>(
  state: HistoryState<Content>,
  current: Content,
): { state: HistoryState<Content>; deck: Content } | null {
  const previous = state.past.at(-1);
  if (!previous) return null;
  return { state: { past: state.past.slice(0, -1), future: [current, ...state.future] }, deck: previous };
}

export function redoHistory<Content>(
  state: HistoryState<Content>,
  current: Content,
): { state: HistoryState<Content>; deck: Content } | null {
  const [next, ...rest] = state.future;
  if (!next) return null;
  return { state: { past: [...state.past, current], future: rest }, deck: next };
}

export function useDeckHistory<Content>(deck: Content, onChange: (deck: Content) => void): DeckHistory<Content> {
  const [history, setHistory] = useState<HistoryState<Content>>({ past: [], future: [] });
  const emitted = useRef<string>(JSON.stringify(deck));

  useEffect(() => {
    const current = JSON.stringify(deck);
    if (current === emitted.current) return;
    emitted.current = current;
    setHistory({ past: [], future: [] });
  }, [deck]);

  const emit = useCallback(
    (next: Content) => {
      emitted.current = JSON.stringify(next);
      onChange(next);
    },
    [onChange],
  );

  const apply = useCallback(
    (next: Content) => {
      if (next === deck) return;
      setHistory((state) => pushHistory(state, deck));
      emit(next);
    },
    [deck, emit],
  );

  const undo = useCallback(() => {
    const result = undoHistory(history, deck);
    if (!result) return;
    setHistory(result.state);
    emit(result.deck);
  }, [history, deck, emit]);

  const redo = useCallback(() => {
    const result = redoHistory(history, deck);
    if (!result) return;
    setHistory(result.state);
    emit(result.deck);
  }, [history, deck, emit]);

  return { apply, undo, redo, canUndo: history.past.length > 0, canRedo: history.future.length > 0 };
}
