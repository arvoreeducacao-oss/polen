import * as Y from "yjs";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import WebSocket from "ws";
import type { DocumentBlock } from "@polen/shared";
import { documentBlocksOfRoom, patchDocumentRoom, type DocumentRoomPatch } from "@polen/shared/document-room";
import { readLiveRoom, writeLiveRoom, type LiveRoomKind } from "@polen/shared/live-room";
import type { LiveFocus } from "../work/editable/document/live-document.ts";

const messageSync = 0;
const messageAwareness = 1;
const messageModelRound = 2;

const joinTimeoutMs = 10_000;
const deliveryTimeoutMs = 10_000;

export const modelParticipantHue = "honey";

export type ModelWork = { round: string; label: string; done: number; total: number };

export type RoomParticipantUser = { name: string; personId: string };

type RoomUserState = { user?: { name?: unknown; personId?: unknown }; stopRound?: unknown };

export class RoomParticipant {
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  private readonly socket: WebSocket;
  private readonly stopListeners = new Set<(round: string) => void>();
  private readonly deliveries: (() => void)[] = [];
  private closedFlag = false;
  private joined: Promise<void>;

  constructor(socket: WebSocket, user: RoomParticipantUser) {
    this.socket = socket;
    socket.binaryType = "nodebuffer";
    this.awareness.setLocalState({ user: { ...user, hue: modelParticipantHue, model: true } });
    let markJoined: () => void = () => undefined;
    let failJoin: (error: Error) => void = () => undefined;
    this.joined = new Promise<void>((resolve, reject) => {
      markJoined = resolve;
      failJoin = reject;
    });
    this.joined.catch(() => undefined);
    const timeout = setTimeout(() => failJoin(new Error("room_timeout")), joinTimeoutMs);
    timeout.unref?.();
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === this) return;
      this.send(this.syncMessage((encoder) => syncProtocol.writeUpdate(encoder, update)));
    });
    this.awareness.on("update", ({ added, updated, removed }: Record<string, number[]>, origin: unknown) => {
      const changed = [...(added ?? []), ...(updated ?? []), ...(removed ?? [])];
      if (origin !== this && changed.includes(this.doc.clientID)) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, messageAwareness);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
        );
        this.send(encoding.toUint8Array(encoder));
      }
      if (origin === this) this.checkStops();
    });
    socket.on("open", () => {
      this.send(this.syncMessage((encoder) => syncProtocol.writeSyncStep1(encoder, this.doc)));
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, messageAwareness);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
      );
      this.send(encoding.toUint8Array(encoder));
    });
    socket.on("message", (data: Buffer) => {
      const decoder = decoding.createDecoder(new Uint8Array(data));
      const kind = decoding.readVarUint(decoder);
      if (kind === messageSync) {
        const reply = encoding.createEncoder();
        encoding.writeVarUint(reply, messageSync);
        const step = syncProtocol.readSyncMessage(decoder, reply, this.doc, this);
        if (encoding.length(reply) > 1) this.send(encoding.toUint8Array(reply));
        if (step === syncProtocol.messageYjsSyncStep2) {
          clearTimeout(timeout);
          markJoined();
          this.deliveries.shift()?.();
        }
      } else if (kind === messageAwareness) {
        awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), this);
      }
    });
    const end = () => {
      clearTimeout(timeout);
      this.closedFlag = true;
      failJoin(new Error("room_closed"));
      for (const deliver of this.deliveries.splice(0)) deliver();
    };
    socket.on("close", end);
    socket.on("error", end);
  }

  get closed(): boolean {
    return this.closedFlag;
  }

  ready(): Promise<void> {
    return this.joined;
  }

  blocks(): DocumentBlock[] {
    return documentBlocksOfRoom(this.doc);
  }

  write(blocks: readonly DocumentBlock[]): DocumentRoomPatch {
    return patchDocumentRoom(this.doc, blocks);
  }

  liveContent(): { kind: LiveRoomKind; content: Record<string, unknown> } | null {
    return readLiveRoom(this.doc);
  }

  writeLive(kind: LiveRoomKind, content: object): void {
    writeLiveRoom(this.doc, kind, content);
  }

  others(): string[] {
    const names: string[] = [];
    for (const [clientId, state] of this.awareness.getStates()) {
      if (clientId === this.doc.clientID) continue;
      const name = (state as RoomUserState).user?.name;
      if (typeof name === "string" && !names.includes(name)) names.push(name.slice(0, 120));
    }
    return names;
  }

  working(work: ModelWork | null): void {
    this.awareness.setLocalStateField("work", work);
  }

  focus(focus: LiveFocus | null): void {
    this.awareness.setLocalStateField("cell", focus && "cell" in focus ? focus.cell : null);
    this.awareness.setLocalStateField("slide", focus && "slide" in focus ? focus.slide : null);
  }

  onStop(listener: (round: string) => void): () => void {
    this.stopListeners.add(listener);
    return () => this.stopListeners.delete(listener);
  }

  modelRound(round: { phase: "start" } | { phase: "end"; model: string }): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageModelRound);
    encoding.writeVarString(encoder, JSON.stringify(round));
    this.send(encoding.toUint8Array(encoder));
  }

  delivered(): Promise<void> {
    if (this.closedFlag) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, deliveryTimeoutMs);
      timer.unref?.();
      this.deliveries.push(() => {
        clearTimeout(timer);
        resolve();
      });
      this.send(this.syncMessage((encoder) => syncProtocol.writeSyncStep1(encoder, this.doc)));
    });
  }

  close(): void {
    this.closedFlag = true;
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], null);
    if (this.socket.readyState === WebSocket.OPEN) this.socket.close(1000, "left");
    else if (this.socket.readyState === WebSocket.CONNECTING) this.socket.terminate();
    this.doc.destroy();
  }

  private checkStops(): void {
    const round = (this.awareness.getLocalState() as { work?: ModelWork | null } | null)?.work?.round;
    if (!round) return;
    for (const [clientId, state] of this.awareness.getStates()) {
      if (clientId === this.doc.clientID) continue;
      if ((state as RoomUserState).stopRound === round) {
        for (const listener of this.stopListeners) listener(round);
        return;
      }
    }
  }

  private syncMessage(write: (encoder: encoding.Encoder) => void): Uint8Array {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageSync);
    write(encoder);
    return encoding.toUint8Array(encoder);
  }

  private send(message: Uint8Array): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(message);
  }
}
