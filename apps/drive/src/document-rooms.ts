import * as Y from "yjs";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { z } from "zod";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { notifyDocumentMentions } from "./document-mentions.ts";
import { directoryPersonFinder, rememberingPersonFinder } from "./person-finder.ts";
import {
  canJoinRoom,
  loadRoom,
  saveRoom,
  writeRoomVersion,
  type RoomContent,
  type RoomVersionResult,
  type StoredRoom,
} from "./document-room-store.ts";
import {
  applyAgentInput,
  failureOf,
  roomContentOf,
  versionTextOf,
  type AgentRoomInput,
  type AgentRoomSave,
} from "./agent-room-save.ts";
import { DriveFailure } from "./items.ts";
import type { DriveNotifier } from "./notify.ts";

export const roomMessageSync = 0;
export const roomMessageAwareness = 1;
export const roomMessageModelRound = 2;

const ModelRound = z.discriminatedUnion("phase", [
  z.object({ phase: z.literal("start") }).strict(),
  z.object({ phase: z.literal("end"), model: z.string().trim().min(1).max(120) }).strict(),
]);

function modelRoundOf(decoder: decoding.Decoder): z.infer<typeof ModelRound> | null {
  try {
    const parsed = ModelRound.safeParse(JSON.parse(decoding.readVarString(decoder)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const roomCloseCodes = {
  restart: 1012,
  accessLost: 4403,
  notSeeded: 4404,
  outdated: 4409,
  changed: 4410,
} as const;

export type RoomPeer = {
  send(message: Uint8Array): void;
  close(code: number, reason: string): void;
};

export type RoomTimers = {
  saveDelayMs: number;
  unloadDelayMs: number;
  versionDelayMs: number;
};

export const defaultRoomTimers: RoomTimers = { saveDelayMs: 3_000, unloadDelayMs: 30_000, versionDelayMs: 5 * 60_000 };

export type RoomVersioning = { store: BlobStore; notifier: DriveNotifier };

type PendingEditor = { caller: DriveCaller; timer: ReturnType<typeof setTimeout> };

type Member = {
  peer: RoomPeer;
  caller: DriveCaller;
  canWrite: boolean;
  clientIds: Set<number>;
  inModelRound: boolean;
  modelRoundEdits: number;
};

class DocumentRoom {
  readonly doc = new Y.Doc({ gc: true });
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  readonly members = new Map<RoomPeer, Member>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private unloadTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> = Promise.resolve();
  private dirty = false;
  private outdated = false;
  private unloaded = false;
  private edits = 0;
  private lastEditor: DriveCaller | null = null;
  private readonly pendingEditors = new Map<string, PendingEditor>();
  private baseVersion: number;
  readonly identity: string;
  readonly itemId: string;
  private readonly sql: Sql;
  private readonly timers: RoomTimers;
  private readonly onUnload: (room: DocumentRoom) => void;
  private readonly versioning: RoomVersioning | null;

  constructor(
    itemId: string,
    stored: StoredRoom,
    sql: Sql,
    timers: RoomTimers,
    versioning: RoomVersioning | null,
    onUnload: (room: DocumentRoom) => void,
  ) {
    this.itemId = itemId;
    this.sql = sql;
    this.timers = timers;
    this.versioning = versioning;
    this.onUnload = onUnload;
    this.baseVersion = stored.baseVersion;
    this.identity = stored.identity;
    Y.applyUpdate(this.doc, stored.state);
    this.awareness.setLocalState(null);
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      this.broadcast(
        syncMessage((encoder) => syncProtocol.writeUpdate(encoder, update)),
        origin,
      );
      this.dirty = true;
      this.edits += 1;
      const editor = origin instanceof Object ? this.members.get(origin as RoomPeer) : undefined;
      if (editor?.inModelRound) editor.modelRoundEdits += 1;
      else if (editor) this.noteEdit(editor.caller);
      this.scheduleSave();
    });
    this.awareness.on(
      "update",
      (change: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        const member = origin instanceof Object ? this.members.get(origin as RoomPeer) : undefined;
        if (member) {
          for (const id of change.added) member.clientIds.add(id);
          for (const id of change.removed) member.clientIds.delete(id);
        }
        const changed = [...change.added, ...change.updated, ...change.removed];
        const message = encoding.createEncoder();
        encoding.writeVarUint(message, roomMessageAwareness);
        encoding.writeVarUint8Array(message, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed));
        this.broadcast(encoding.toUint8Array(message), null);
      },
    );
  }

  join(peer: RoomPeer, caller: DriveCaller, canWrite: boolean): void {
    if (this.unloadTimer) {
      clearTimeout(this.unloadTimer);
      this.unloadTimer = null;
    }
    this.members.set(peer, { peer, caller, canWrite, clientIds: new Set(), inModelRound: false, modelRoundEdits: 0 });
    peer.send(syncMessage((encoder) => syncProtocol.writeSyncStep1(encoder, this.doc)));
    const states = [...this.awareness.getStates().keys()];
    if (states.length > 0) {
      const message = encoding.createEncoder();
      encoding.writeVarUint(message, roomMessageAwareness);
      encoding.writeVarUint8Array(message, awarenessProtocol.encodeAwarenessUpdate(this.awareness, states));
      peer.send(encoding.toUint8Array(message));
    }
  }

  receive(peer: RoomPeer, message: Uint8Array): void {
    const member = this.members.get(peer);
    if (!member) return;
    const decoder = decoding.createDecoder(message);
    const kind = decoding.readVarUint(decoder);
    if (kind === roomMessageSync) {
      const step = decoding.readVarUint(decoder);
      if (step === syncProtocol.messageYjsSyncStep1) {
        peer.send(syncMessage((encoder) => syncProtocol.readSyncStep1(decoder, encoder, this.doc)));
        return;
      }
      if (!member.canWrite || this.outdated) return;
      if (step === syncProtocol.messageYjsSyncStep2) syncProtocol.readSyncStep2(decoder, this.doc, peer);
      else if (step === syncProtocol.messageYjsUpdate) syncProtocol.readUpdate(decoder, this.doc, peer);
      return;
    }
    if (kind === roomMessageAwareness) {
      awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), peer);
      return;
    }
    if (kind === roomMessageModelRound && member.canWrite) {
      const round = modelRoundOf(decoder);
      if (round?.phase === "start") {
        void this.versionFor(member.caller.personId);
        member.inModelRound = true;
        member.modelRoundEdits = 0;
      } else if (round?.phase === "end" && member.inModelRound) {
        member.inModelRound = false;
        if (member.modelRoundEdits > 0) void this.writeVersion(member.caller, round.model);
        member.modelRoundEdits = 0;
      }
    }
  }

  leave(peer: RoomPeer): void {
    const member = this.members.get(peer);
    if (!member) return;
    this.members.delete(peer);
    awarenessProtocol.removeAwarenessStates(this.awareness, [...member.clientIds], null);
    if (this.members.size > 0) return;
    void this.flush();
    void this.versionPending();
    this.scheduleUnload();
  }

  private noteEdit(caller: DriveCaller): void {
    this.lastEditor = caller;
    if (!this.versioning || this.pendingEditors.has(caller.personId)) return;
    const timer = setTimeout(() => void this.versionFor(caller.personId), this.timers.versionDelayMs);
    timer.unref?.();
    this.pendingEditors.set(caller.personId, { caller, timer });
  }

  private versionFor(personId: string): Promise<void> {
    const pending = this.pendingEditors.get(personId);
    if (!pending) return Promise.resolve();
    clearTimeout(pending.timer);
    this.pendingEditors.delete(personId);
    return this.writeVersion(pending.caller);
  }

  versionPending(): Promise<void> {
    if (this.pendingEditors.size === 0) return Promise.resolve();
    const lastPending = this.lastEditor ? this.pendingEditors.get(this.lastEditor.personId) : undefined;
    const author = lastPending?.caller ?? [...this.pendingEditors.values()][0]?.caller;
    for (const pending of this.pendingEditors.values()) clearTimeout(pending.timer);
    this.pendingEditors.clear();
    return author ? this.writeVersion(author) : Promise.resolve();
  }

  private writeVersion(author: DriveCaller, model: string | null = null): Promise<void> {
    return this.persistVersion(author, model).then(() => undefined);
  }

  private persistVersion(author: DriveCaller, model: string | null): Promise<RoomVersionResult | null> {
    const versioning = this.versioning;
    if (!versioning) return Promise.resolve(null);
    let outcome: RoomVersionResult | null = null;
    const run = this.saving.then(async () => {
      if (this.outdated || this.unloaded) return;
      const editsAtWrite = this.edits;
      try {
        const result = await writeRoomVersion(this.sql, versioning.store, {
          itemId: this.itemId,
          identity: this.identity,
          baseVersion: this.baseVersion,
          author,
          madeByModel: model,
          ...this.content(),
          state: Y.encodeStateAsUpdate(this.doc),
        });
        outcome = result;
        if (result.kind === "outdated") {
          this.markOutdated();
          return;
        }
        if (result.kind !== "saved") return;
        this.baseVersion = result.version;
        if (this.edits === editsAtWrite) this.dirty = false;
        await notifyDocumentMentions(this.sql, versioning.notifier, author, {
          itemId: this.itemId,
          version: result.version,
          manifest: result.manifest,
          mentions: result.mentions,
        });
      } catch {
        if (!this.unloaded) this.noteEdit(author);
      }
    });
    this.saving = run;
    return run.then(() => outcome);
  }

  async applyAgent(caller: DriveCaller, input: AgentRoomInput): Promise<AgentRoomSave> {
    const versioning = this.versioning;
    if (!versioning) throw new DriveFailure("unavailable", 409);
    await this.versionPending();
    if (this.outdated || this.unloaded || this.baseVersion < input.baseVersion) {
      throw new DriveFailure("version_conflict", 409);
    }
    const base = await versionTextOf(
      this.sql,
      versioning.store,
      this.itemId,
      input.edit ? this.baseVersion : input.baseVersion,
    );
    if (this.outdated || this.unloaded) throw new DriveFailure("version_conflict", 409);
    const people = rememberingPersonFinder(directoryPersonFinder(this.sql));
    const probe = new Y.Doc();
    try {
      Y.applyUpdate(probe, Y.encodeStateAsUpdate(this.doc));
      await applyAgentInput(probe, base, input, people.find);
    } finally {
      probe.destroy();
    }
    if (input.dryRun) return { saved: false };
    if (this.outdated || this.unloaded) throw new DriveFailure("version_conflict", 409);
    await applyAgentInput(this.doc, base, input, people.remembered);
    const result = await this.persistVersion(caller, input.model ?? null);
    const failure = failureOf(result);
    if (failure) throw failure;
    return { saved: result?.kind === "saved" };
  }

  private content(): RoomContent {
    return roomContentOf(this.doc);
  }

  private scheduleUnload(): void {
    if (this.unloadTimer || this.unloaded) return;
    this.unloadTimer = setTimeout(() => {
      this.unloadTimer = null;
      if (this.members.size > 0) return;
      void this.flush().then(() => {
        if (this.members.size > 0) return;
        if (this.hasUnsavedChanges) this.scheduleUnload();
        else this.unload();
      });
    }, this.timers.unloadDelayMs);
    this.unloadTimer.unref?.();
  }

  async recheck(): Promise<void> {
    const current = await this.sql.query<{ current_version: number }>(
      "SELECT current_version FROM items WHERE id = $1",
      [this.itemId],
    );
    if (Number(current.rows[0]?.current_version ?? -1) !== this.baseVersion) {
      await this.flush();
      this.markOutdated();
      return;
    }
    const decisions = new Map<string, Promise<{ canWrite: boolean } | null>>();
    for (const member of this.members.values()) {
      const key = member.caller.personId;
      if (!decisions.has(key)) {
        decisions.set(
          key,
          canJoinRoom(this.sql, member.caller, this.itemId).catch((error: unknown) => {
            if (error instanceof DriveFailure) return null;
            throw error;
          }),
        );
      }
    }
    for (const member of [...this.members.values()]) {
      const decision = await decisions.get(member.caller.personId);
      if (decision === undefined) continue;
      if (decision === null) {
        member.peer.close(roomCloseCodes.accessLost, "access_lost");
        this.leave(member.peer);
        continue;
      }
      member.canWrite = decision.canWrite;
    }
  }

  flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.saving = this.saving.then(async () => {
      if (!this.dirty || this.outdated) return;
      this.dirty = false;
      const stored: StoredRoom = {
        identity: this.identity,
        state: Y.encodeStateAsUpdate(this.doc),
        baseVersion: this.baseVersion,
      };
      try {
        const saved = await saveRoom(this.sql, this.itemId, stored);
        if (!saved) this.markOutdated();
      } catch {
        this.dirty = true;
        this.scheduleSave();
      }
    });
    return this.saving;
  }

  get hasUnsavedChanges(): boolean {
    return (this.dirty || this.pendingEditors.size > 0) && !this.outdated;
  }

  closeAll(code: number, reason: string): void {
    for (const member of [...this.members.values()]) {
      member.peer.close(code, reason);
      this.leave(member.peer);
    }
  }

  unload(): void {
    if (this.unloaded) return;
    this.unloaded = true;
    for (const pending of this.pendingEditors.values()) clearTimeout(pending.timer);
    this.pendingEditors.clear();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    if (this.unloadTimer) clearTimeout(this.unloadTimer);
    this.awareness.destroy();
    this.doc.destroy();
    this.onUnload(this);
  }

  markOutdated(): void {
    if (this.outdated) return;
    this.outdated = true;
    this.closeAll(roomCloseCodes.outdated, "outdated");
    this.unload();
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flush();
    }, this.timers.saveDelayMs);
    this.saveTimer.unref?.();
  }

  private broadcast(message: Uint8Array, except: unknown): void {
    for (const member of this.members.values()) {
      if (member.peer !== except) member.peer.send(message);
    }
  }
}

function syncMessage(write: (encoder: encoding.Encoder) => void): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, roomMessageSync);
  write(encoder);
  return encoding.toUint8Array(encoder);
}

export class DocumentRooms {
  private readonly rooms = new Map<string, Promise<DocumentRoom | null>>();
  private closing = false;
  private readonly sql: Sql;
  private readonly timers: RoomTimers;
  private readonly versioning: RoomVersioning | null;

  constructor(sql: Sql, timers: Partial<RoomTimers> = {}, versioning: RoomVersioning | null = null) {
    this.sql = sql;
    this.timers = { ...defaultRoomTimers, ...timers };
    this.versioning = versioning;
  }

  isLoaded(itemId: string): boolean {
    return this.rooms.has(itemId);
  }

  async join(itemId: string, identity: string, peer: RoomPeer, caller: DriveCaller): Promise<RoomMembership> {
    if (this.closing) throw new DriveFailure("unavailable", 409);
    const { canWrite } = await canJoinRoom(this.sql, caller, itemId);
    if (this.closing) throw new DriveFailure("unavailable", 409);
    let room = await this.open(itemId);
    if (room && room.identity !== identity && (await loadRoom(this.sql, itemId))?.identity === identity) {
      room.markOutdated();
      room = await this.open(itemId);
    }
    if (this.closing) throw new DriveFailure("unavailable", 409);
    if (!room) throw new DriveFailure("room_not_seeded", 409);
    if (room.identity !== identity) throw new DriveFailure("room_changed", 409);
    room.join(peer, caller, canWrite);
    return {
      receive: (message) => room.receive(peer, message),
      leave: () => room.leave(peer),
    };
  }

  async saveFromAgent(itemId: string, caller: DriveCaller, input: AgentRoomInput): Promise<AgentRoomSave | null> {
    if (this.closing) throw new DriveFailure("unavailable", 409);
    const { canWrite } = await canJoinRoom(this.sql, caller, itemId);
    if (!canWrite) throw new DriveFailure("forbidden", 403);
    const room = await this.open(itemId);
    if (!room) return null;
    return room.applyAgent(caller, input);
  }

  async recheck(): Promise<void> {
    for (const pending of this.rooms.values()) {
      const room = await pending;
      if (room) await room.recheck();
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    const rooms = (await Promise.all(this.rooms.values())).filter((room): room is DocumentRoom => room !== null);
    for (const room of rooms) room.closeAll(roomCloseCodes.restart, "restart");
    await Promise.all(rooms.map((room) => room.versionPending()));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await Promise.all(rooms.map((room) => room.flush()));
      if (!rooms.some((room) => room.hasUnsavedChanges)) break;
    }
    for (const room of rooms) room.unload();
  }

  private open(itemId: string): Promise<DocumentRoom | null> {
    const existing = this.rooms.get(itemId);
    if (existing) return existing;
    if (this.closing) return Promise.resolve(null);
    const opening = loadRoom(this.sql, itemId).then((stored) => {
      if (!stored) {
        this.rooms.delete(itemId);
        return null;
      }
      return new DocumentRoom(itemId, stored, this.sql, this.timers, this.versioning, (gone) => {
        if (this.rooms.get(itemId) === opening) this.rooms.delete(gone.itemId);
      });
    });
    opening.catch(() => this.rooms.delete(itemId));
    this.rooms.set(itemId, opening);
    return opening;
  }
}

export type RoomMembership = { receive: (message: Uint8Array) => void; leave: () => void };
