const listeners = new Map<string, Set<() => void>>();

export function askToFind(artifactId: string): void {
  for (const listener of listeners.get(artifactId) ?? []) listener();
}

export function onFindAsked(artifactId: string, listener: () => void): () => void {
  const known = listeners.get(artifactId) ?? new Set();
  known.add(listener);
  listeners.set(artifactId, known);
  return () => {
    known.delete(listener);
    if (known.size === 0) listeners.delete(artifactId);
  };
}
