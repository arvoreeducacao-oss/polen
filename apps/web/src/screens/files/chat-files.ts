type Source = { known: boolean; loading: boolean; error: unknown };

export function chatFilesState({
  driveReady,
  computerAway,
  library,
  links,
}: {
  driveReady: boolean;
  computerAway: boolean;
  library: Source;
  links: Source;
}): Source & { waiting: boolean } {
  if (!driveReady) return { known: true, loading: library.loading, waiting: false, error: library.error };
  const known = library.known && links.known;
  const pending = library.loading || links.loading;
  const waiting = computerAway && pending;
  return {
    known,
    loading: pending && !waiting,
    waiting,
    error: known ? null : (library.error ?? links.error),
  };
}
