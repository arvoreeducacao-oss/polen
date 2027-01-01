export type DocumentRequest = "find" | "outline";

const listeners = new Map<string, Set<() => void>>();
const keyOf = (artifactId: string, request: DocumentRequest) => `${request} ${artifactId}`;

export function askDocument(artifactId: string, request: DocumentRequest): void {
  for (const listener of listeners.get(keyOf(artifactId, request)) ?? []) listener();
}

export function onDocumentAsked(artifactId: string, request: DocumentRequest, listener: () => void): () => void {
  const key = keyOf(artifactId, request);
  const known = listeners.get(key) ?? new Set();
  known.add(listener);
  listeners.set(key, known);
  return () => {
    known.delete(listener);
    if (known.size === 0) listeners.delete(key);
  };
}
