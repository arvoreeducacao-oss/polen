export function draftOf(state: unknown): string | null {
  if (typeof state !== "object" || state === null || !("draft" in state)) return null;
  return typeof state.draft === "string" && state.draft.trim() ? state.draft : null;
}
