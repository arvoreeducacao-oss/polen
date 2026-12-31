import { randomUUID } from "node:crypto";
import { brand } from "@polen/shared/brand";
import type { LiveDocumentSession, LiveDocuments } from "../work/editable/document/live-document.ts";
import type { DocumentRoomClient } from "./document-rooms.ts";
import type { DriveLinks } from "./links.ts";
import { RoomParticipant } from "./room-participant.ts";

const idleMs = 60_000;

type Joined = { participant: RoomParticipant; identity: string; idle: ReturnType<typeof setTimeout> | null };

export type LiveDocumentsDeps = {
  rooms: DocumentRoomClient;
  links: Pick<DriveLinks, "get" | "put">;
  stopTurn: (conversationId: string) => void;
  idleMs?: number;
};

export class DriveLiveDocuments implements LiveDocuments {
  private readonly joined = new Map<string, Joined>();
  private readonly deps: LiveDocumentsDeps;

  constructor(deps: LiveDocumentsDeps) {
    this.deps = deps;
  }

  async open(artifactId: string, conversationId: string): Promise<LiveDocumentSession | null> {
    const link = await this.deps.links.get("artifact", artifactId);
    if (!link || !this.deps.rooms.available()) return null;
    const status = await this.deps.rooms.status(link.itemId);
    if (!status.ok || !status.data.identity) return null;
    const participant = await this.join(link.itemId, status.data.identity);
    return participant ? this.session(link.itemId, participant, conversationId) : null;
  }

  async settled(artifactId: string, localVersion: number): Promise<void> {
    const link = await this.deps.links.get("artifact", artifactId);
    if (link) await this.deps.links.put({ ...link, localVersion: String(localVersion) });
  }

  close(): void {
    for (const joined of this.joined.values()) {
      if (joined.idle) clearTimeout(joined.idle);
      joined.participant.close();
    }
    this.joined.clear();
  }

  private async join(itemId: string, identity: string): Promise<RoomParticipant | null> {
    const existing = this.joined.get(itemId);
    if (existing && existing.identity === identity && !existing.participant.closed) {
      if (existing.idle) clearTimeout(existing.idle);
      existing.idle = null;
      return existing.participant;
    }
    if (existing) this.leave(itemId);
    const socket = this.deps.rooms.connect(itemId, identity);
    if (!socket) return null;
    const participant = new RoomParticipant(socket, { name: brand.name, personId: brand.slug });
    try {
      await participant.ready();
    } catch {
      participant.close();
      return null;
    }
    this.joined.set(itemId, { participant, identity, idle: null });
    return participant;
  }

  private leaveLater(itemId: string): void {
    const joined = this.joined.get(itemId);
    if (!joined) return;
    if (joined.idle) clearTimeout(joined.idle);
    joined.idle = setTimeout(() => this.leave(itemId), this.deps.idleMs ?? idleMs);
    joined.idle.unref?.();
  }

  private leave(itemId: string): void {
    const joined = this.joined.get(itemId);
    if (!joined) return;
    if (joined.idle) clearTimeout(joined.idle);
    joined.participant.close();
    this.joined.delete(itemId);
  }

  private session(itemId: string, participant: RoomParticipant, conversationId: string): LiveDocumentSession {
    const round = randomUUID();
    let label = "";
    let total = 0;
    let stopped = false;
    const unsubscribe = participant.onStop((stoppedRound) => {
      if (stoppedRound !== round || stopped) return;
      stopped = true;
      this.deps.stopTurn(conversationId);
    });
    return {
      others: () => participant.others(),
      blocks: () => participant.blocks(),
      write: (blocks) => participant.write(blocks),
      liveContent: () => participant.liveContent(),
      writeLiveContent: (kind, content) => participant.writeLive(kind, content),
      begin: (nextLabel, nextTotal) => {
        label = nextLabel;
        total = nextTotal;
        participant.modelRound({ phase: "start" });
        participant.working({ round, label, done: 0, total });
      },
      step: (done) => participant.working({ round, label, done, total }),
      focus: (focus) => participant.focus(focus),
      stopped: () => stopped || participant.closed,
      end: async (model) => {
        unsubscribe();
        participant.working(null);
        participant.focus(null);
        participant.modelRound({ phase: "end", model: model ?? brand.name });
        await participant.delivered();
        this.leaveLater(itemId);
      },
    };
  }
}
