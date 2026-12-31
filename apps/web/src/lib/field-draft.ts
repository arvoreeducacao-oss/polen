import { useState } from "react";

export type FieldDraft = { text: string; received: string; sent: readonly string[] };

export function startDraft(value: string): FieldDraft {
  return { text: value, received: value, sent: [] };
}

export function draftTyped(draft: FieldDraft, text: string): FieldDraft {
  return { ...draft, text, sent: [...draft.sent, text] };
}

export function draftReceived(draft: FieldDraft, value: string): FieldDraft {
  if (value === draft.received) return draft;
  const answered = draft.sent.lastIndexOf(value);
  if (answered === -1) return startDraft(value);
  return { ...draft, received: value, sent: draft.sent.slice(answered + 1) };
}

export function useFieldDraft(value: string) {
  const [stored, setStored] = useState(() => startDraft(value));
  const draft = draftReceived(stored, value);
  if (draft !== stored) setStored(draft);
  return {
    text: draft.text,
    type: (text: string) => setStored((current) => draftTyped(current, text)),
    settle: () => setStored(startDraft(value)),
  };
}
