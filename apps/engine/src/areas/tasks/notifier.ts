import type { TaskNotification } from "@polen/shared";

export type TaskNotificationListener = (notification: TaskNotification) => void | Promise<void>;

export class TaskNotifier {
  private readonly listeners = new Set<TaskNotificationListener>();

  on(listener: TaskNotificationListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(notification: TaskNotification): void {
    for (const listener of this.listeners) {
      try {
        void Promise.resolve(listener(notification)).catch(() => undefined);
      } catch {
        continue;
      }
    }
  }
}
