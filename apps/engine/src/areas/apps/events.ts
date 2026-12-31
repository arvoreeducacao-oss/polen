import type { AppEvent } from "@polen/shared";

export type AppEventListener = (event: AppEvent) => void;

type Subscriber = { listener: AppEventListener; desktop: string | null };

function reachesEveryDesktop(event: AppEvent): boolean {
  if (event.type === "apps.changed") return true;
  if (event.type === "app.menu_bar") return event.title === null;
  if (event.type === "app.always_on_top") return !event.on;
  return false;
}

export class AppEvents {
  private readonly subscribers = new Set<Subscriber>();
  private readonly desktop: () => string | null;

  constructor(desktop: () => string | null = () => null) {
    this.desktop = desktop;
  }

  on(listener: AppEventListener): () => void {
    const subscriber: Subscriber = { listener, desktop: this.desktop() };
    this.subscribers.add(subscriber);
    return () => {
      this.subscribers.delete(subscriber);
    };
  }

  emit(event: AppEvent): void {
    const from = reachesEveryDesktop(event) ? null : this.desktop();
    for (const subscriber of this.subscribers) {
      if (from !== null && subscriber.desktop !== null && subscriber.desktop !== from) continue;
      try {
        subscriber.listener(event);
      } catch {
        continue;
      }
    }
  }
}
