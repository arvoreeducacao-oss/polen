import type { StreamEvent } from "@polen/shared";

type Listener = (event: StreamEvent) => void;
type AnyListener = (conversationId: string, event: StreamEvent) => void;

export class StreamHub {
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly everywhere = new Set<AnyListener>();

  subscribeAll(listener: AnyListener): () => void {
    this.everywhere.add(listener);
    return () => {
      this.everywhere.delete(listener);
    };
  }

  subscribe(conversationId: string, listener: Listener): () => void {
    let set = this.listeners.get(conversationId);
    if (!set) {
      set = new Set();
      this.listeners.set(conversationId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(conversationId);
    };
  }

  publish(conversationId: string, event: StreamEvent): void {
    for (const listener of this.listeners.get(conversationId) ?? []) {
      try {
        listener(event);
      } catch {
        continue;
      }
    }
    for (const listener of this.everywhere) {
      try {
        listener(conversationId, event);
      } catch {
        continue;
      }
    }
  }
}
