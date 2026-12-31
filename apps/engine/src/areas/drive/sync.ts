import type { DriveSaveSource } from "@polen/shared";
import type { StreamHub } from "../../chat/stream-hub.ts";
import type { ArtifactRepository } from "../work/artifacts/repository.ts";
import type { DriveLinks } from "./links.ts";
import type { DriveSaver } from "./save.ts";

const maxArtifactsPerConversation = 200;

export class DriveSync {
  private readonly hub: StreamHub;
  private readonly saver: DriveSaver;
  private readonly links: DriveLinks;
  private readonly artifacts: ArtifactRepository;
  private readonly autoSave: { nudge: () => void } | null;
  private readonly delayMs: number;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly running = new Map<string, Promise<void>>();
  private stopListening: (() => void) | null = null;

  constructor(deps: {
    hub: StreamHub;
    saver: DriveSaver;
    links: DriveLinks;
    artifacts: ArtifactRepository;
    autoSave?: { nudge: () => void } | null;
    delayMs?: number;
  }) {
    this.hub = deps.hub;
    this.saver = deps.saver;
    this.links = deps.links;
    this.artifacts = deps.artifacts;
    this.autoSave = deps.autoSave ?? null;
    this.delayMs = deps.delayMs ?? 1_500;
  }

  start(): void {
    this.stopListening ??= this.hub.subscribeAll((conversationId, event) => {
      if (event.type !== "done" || event.status !== "done") return;
      void this.conversationChanged(conversationId);
      this.autoSave?.nudge();
    });
  }

  stop(): void {
    this.stopListening?.();
    this.stopListening = null;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  pending(): boolean {
    return this.timers.size > 0 || this.running.size > 0;
  }

  artifactChanged(artifactId: string): void {
    this.schedule("artifact", artifactId);
    this.autoSave?.nudge();
  }

  async flush(): Promise<void> {
    const due = [...this.timers.keys()];
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    await Promise.all(due.map((key) => this.run(key)));
    await Promise.all(this.running.values());
  }

  private async conversationChanged(conversationId: string): Promise<void> {
    this.schedule("conversation", conversationId);
    const artifacts = await this.artifacts.list({ conversationId, limit: maxArtifactsPerConversation });
    for (const artifact of artifacts) this.schedule("artifact", artifact.id);
  }

  private schedule(kind: DriveSaveSource, id: string): void {
    const key = `${kind}:${id}`;
    const pending = this.timers.get(key);
    if (pending) clearTimeout(pending);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.run(key);
      }, this.delayMs),
    );
  }

  private run(key: string): Promise<void> {
    const previous = this.running.get(key) ?? Promise.resolve();
    const next = previous.then(() => this.syncOne(key)).catch(() => undefined);
    this.running.set(key, next);
    void next.finally(() => {
      if (this.running.get(key) === next) this.running.delete(key);
    });
    return next;
  }

  private async syncOne(key: string): Promise<void> {
    const separator = key.indexOf(":");
    const kind = key.slice(0, separator) as DriveSaveSource;
    const id = key.slice(separator + 1);
    const link = await this.links.get(kind, id);
    if (!link) return;
    const result = await this.saver.save(
      { kind, id, parentId: null, includeAttachments: link.includeAttachments },
      { onlyIfChanged: true },
    );
    if (!result.ok) await this.links.markFailed(kind, id, result.error);
  }
}
