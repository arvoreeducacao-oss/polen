import { BlockNoteEditor } from "@blocknote/core";
import { prosemirrorToYXmlFragment } from "y-prosemirror";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as Y from "yjs";
import type { DocumentBlock, DocumentWidth } from "@polen/shared";
import { documentRoomFragmentName, setDocumentRoomWidth } from "@polen/shared/document-room";
import type { BlockOperations } from "./copy-changes.ts";
import { documentSchema, type DocumentEditorBlock } from "./document-schema.ts";
import { toEditorBlocks } from "./editor-blocks.ts";
import { seedColumnCells } from "./table-column-cells.ts";
import { seedRowIds } from "./table-row-ids.ts";

export const roomFragmentName = documentRoomFragmentName;

const messageSync = 0;
const messageAwareness = 1;

const unsureDeliveryMs = 5_000;

export const roomEndCodes = { accessLost: 4403, notSeeded: 4404, outdated: 4409, changed: 4410 } as const;

export type RoomEnd = "access_lost" | "start_over";

export type RoomLink = "connecting" | "live" | "offline";

export const roomHues = ["sky", "water", "lilac", "coral", "rose", "ruby"] as const;

export type PersonHue = (typeof roomHues)[number];

export const modelHue = "honey";

export type RoomHue = PersonHue | typeof modelHue;

const hueColors: Record<RoomHue, string> = {
  honey: "#ffc21a",
  sky: "#2f6fe0",
  water: "#0e9384",
  lilac: "#6c55e0",
  coral: "#e0583a",
  rose: "#9a3e9a",
  ruby: "#c2372b",
};

export type RoomUser = { name: string; color: string; hue: RoomHue; personId: string; model?: true };

export type ModelWork = { round: string; label: string; done: number; total: number };

export type RoomEditorAccess = {
  read: () => DocumentBlock[];
  apply: (operations: BlockOperations) => void;
};

export class RoomEditorBridge {
  private access: RoomEditorAccess | null = null;

  attach(access: RoomEditorAccess): () => void {
    this.access = access;
    return () => {
      if (this.access === access) this.access = null;
    };
  }

  read(): DocumentBlock[] | null {
    return this.access?.read() ?? null;
  }

  apply(operations: BlockOperations): boolean {
    if (!this.access) return false;
    this.access.apply(operations);
    return true;
  }
}

export type DocumentRoomBinding = {
  doc: Y.Doc;
  fragment: Y.XmlFragment;
  awareness: awarenessProtocol.Awareness;
  user: RoomUser;
  canWrite: boolean;
  bridge: RoomEditorBridge;
};

export function roomHueOf(personId: string): PersonHue {
  let hash = 0;
  for (const char of personId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return roomHues[hash % roomHues.length] ?? "sky";
}

export function roomUserOf(personId: string, name: string): RoomUser {
  const hue = roomHueOf(personId);
  return { name, color: hueColors[hue], hue, personId };
}

function isRoomHue(value: unknown): value is PersonHue {
  return typeof value === "string" && (roomHues as readonly string[]).includes(value);
}

export function roomUserFrom(state: unknown): RoomUser | null {
  if (typeof state !== "object" || state === null || !("user" in state)) return null;
  const user = (state as { user: unknown }).user;
  if (typeof user !== "object" || user === null) return null;
  const { name, personId, hue, model } = user as Record<string, unknown>;
  if (typeof name !== "string" || typeof personId !== "string") return null;
  if (model === true) return { name: name.slice(0, 120), color: hueColors.honey, hue: modelHue, personId, model };
  if (!isRoomHue(hue)) return null;
  return { name: name.slice(0, 120), color: hueColors[hue], hue, personId };
}

export function modelWorkFrom(state: unknown): ModelWork | null {
  if (typeof state !== "object" || state === null || !("work" in state)) return null;
  if (roomUserFrom(state)?.model !== true) return null;
  const work = (state as { work: unknown }).work;
  if (typeof work !== "object" || work === null) return null;
  const { round, label, done, total } = work as Record<string, unknown>;
  if (typeof round !== "string" || typeof label !== "string") return null;
  if (typeof done !== "number" || typeof total !== "number" || total < 1 || done < 0) return null;
  return { round: round.slice(0, 64), label: label.slice(0, 80), done: Math.min(done, total), total };
}

export function renderRoomCursor(user: { name: string; color: string; hue?: string }): HTMLElement {
  const hue = isRoomHue(user.hue) ? user.hue : "sky";
  const base = document.createElement("span");
  base.className = "bn-collaboration-cursor__base room-cursor";
  base.style.setProperty("--person", `var(--${hue}, ${hueColors[hue]})`);
  const caret = document.createElement("span");
  caret.className = "bn-collaboration-cursor__caret";
  caret.setAttribute("contenteditable", "false");
  const label = document.createElement("span");
  label.className = "bn-collaboration-cursor__label";
  label.textContent = user.name;
  caret.append(label);
  base.append("\u2060", caret, "\u2060");
  return base;
}

export function roomStateOf(blocks: readonly DocumentBlock[], width?: DocumentWidth): Uint8Array {
  const editor = BlockNoteEditor.create({
    schema: documentSchema,
    tables: { headers: true },
    initialContent: blocks.length > 0 ? toEditorBlocks<DocumentEditorBlock>([...blocks]) : undefined,
  });
  seedRowIds(editor);
  seedColumnCells(editor);
  const doc = new Y.Doc();
  prosemirrorToYXmlFragment(editor.prosemirrorState.doc, doc.getXmlFragment(roomFragmentName));
  if (width) setDocumentRoomWidth(doc, width);
  const state = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return state;
}

export function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export type RoomConnectionOptions = {
  ticket: () => Promise<string>;
  socketUrl: (ticket: string) => string;
  onLink: (link: RoomLink) => void;
  onEnd: (end: RoomEnd) => void;
  onPending?: (pending: boolean) => void;
  onSynced?: () => void;
  createSocket?: (url: string) => WebSocket;
  retryMs?: (attempt: number) => number;
};

const endFor: Partial<Record<number, RoomEnd>> = {
  [roomEndCodes.accessLost]: "access_lost",
  [roomEndCodes.notSeeded]: "start_over",
  [roomEndCodes.outdated]: "start_over",
  [roomEndCodes.changed]: "start_over",
};

export class DocumentRoomConnection {
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  readonly fragment = this.doc.getXmlFragment(roomFragmentName);
  private socket: WebSocket | null = null;
  private attempt = 0;
  private stopped = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private pending = false;
  private synced = false;
  private lastLocalChange = 0;
  private readonly options: RoomConnectionOptions;

  constructor(options: RoomConnectionOptions) {
    this.options = options;
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === this) return;
      this.lastLocalChange = Date.now();
      if (this.socket?.readyState !== WebSocket.OPEN) this.markPending(true);
      this.send((encoder) => {
        encoding.writeVarUint(encoder, messageSync);
        syncProtocol.writeUpdate(encoder, update);
      });
    });
    this.awareness.on(
      "update",
      (change: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        if (origin === this) return;
        const changed = [...change.added, ...change.updated, ...change.removed];
        this.send((encoder) => {
          encoding.writeVarUint(encoder, messageAwareness);
          encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed));
        });
      },
    );
  }

  start(): void {
    void this.open();
  }

  retryNow(): void {
    if (this.stopped || this.socket) return;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    void this.open();
  }

  private markPending(pending: boolean): void {
    if (this.pending === pending) return;
    this.pending = pending;
    this.options.onPending?.(pending);
  }

  private markSynced(): void {
    if (this.synced) return;
    this.synced = true;
    this.options.onSynced?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], this);
    this.socket?.close(1000, "left");
    this.socket = null;
    this.awareness.destroy();
    this.doc.destroy();
  }

  private send(write: (encoder: encoding.Encoder) => void): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const encoder = encoding.createEncoder();
    write(encoder);
    this.socket.send(encoding.toUint8Array(encoder));
  }

  private async open(): Promise<void> {
    if (this.stopped) return;
    this.options.onLink(this.attempt === 0 ? "connecting" : "offline");
    let ticket: string;
    try {
      ticket = await this.options.ticket();
    } catch {
      this.later();
      return;
    }
    if (this.stopped) return;
    const url = this.options.socketUrl(ticket);
    const socket = this.options.createSocket ? this.options.createSocket(url) : new WebSocket(url);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    let answered = false;
    socket.onopen = () => {
      this.send((encoder) => {
        encoding.writeVarUint(encoder, messageSync);
        syncProtocol.writeSyncStep1(encoder, this.doc);
      });

      if (this.awareness.getLocalState() !== null) {
        this.send((encoder) => {
          encoding.writeVarUint(encoder, messageAwareness);
          encoding.writeVarUint8Array(
            encoder,
            awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
          );
        });
      }
    };
    socket.onmessage = (event: MessageEvent) => {
      if (!(event.data instanceof ArrayBuffer)) return;
      if (!answered && this.socket === socket) {
        answered = true;
        this.attempt = 0;
        this.options.onLink("live");
      }
      this.receive(new Uint8Array(event.data));
    };
    socket.onclose = (event: CloseEvent) => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (Date.now() - this.lastLocalChange < unsureDeliveryMs) this.markPending(true);
      const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID);
      awarenessProtocol.removeAwarenessStates(this.awareness, others, this);
      const end = endFor[event.code];
      if (end) {
        this.stopped = true;
        this.options.onEnd(end);
        return;
      }
      this.later();
    };
  }

  private receive(message: Uint8Array): void {
    const decoder = decoding.createDecoder(message);
    const kind = decoding.readVarUint(decoder);
    if (kind === messageSync) {
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, messageSync);
      const step = syncProtocol.readSyncMessage(decoder, reply, this.doc, this);
      if (step === syncProtocol.messageYjsSyncStep2) this.markSynced();
      if (encoding.length(reply) > 1 && this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(encoding.toUint8Array(reply));
        this.markPending(false);
      }
      return;
    }
    if (kind === messageAwareness) {
      awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), this);
    }
  }

  private later(): void {
    if (this.stopped) return;
    this.attempt += 1;
    this.options.onLink("offline");
    const wait = this.options.retryMs?.(this.attempt) ?? Math.min(250 * 2 ** this.attempt, 5_000);
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.open();
    }, wait);
  }
}
