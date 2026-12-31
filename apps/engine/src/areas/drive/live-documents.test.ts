import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import * as Y from "yjs";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import type { DocumentBlock } from "@polen/shared";
import { documentBlocksOfRoom, writeDocumentBlocksToRoom } from "@polen/shared/document-room";
import type { DocumentRoomClient } from "./document-rooms.ts";
import type { StoredLink } from "./links.ts";
import { DriveLiveDocuments } from "./live-documents.ts";

const paragraph = (id: string, words: string): DocumentBlock => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text: words, styles: {} }],
  children: [],
});

type Room = {
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  rounds: unknown[];
  server: WebSocketServer;
  url: string;
};

function frame(kind: number, write: (encoder: encoding.Encoder) => void): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, kind);
  write(encoder);
  return encoding.toUint8Array(encoder);
}

async function openRoom(blocks: DocumentBlock[]): Promise<Room> {
  const doc = new Y.Doc();
  writeDocumentBlocksToRoom(doc, blocks);
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null);
  const rounds: unknown[] = [];
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  const sockets = new Set<WebSocket>();
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    for (const socket of sockets) {
      if (socket !== origin) socket.send(frame(0, (encoder) => syncProtocol.writeUpdate(encoder, update)));
    }
  });
  awareness.on("update", ({ added, updated, removed }: Record<string, number[]>) => {
    const changed = [...(added ?? []), ...(updated ?? []), ...(removed ?? [])];
    const message = frame(1, (encoder) =>
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, changed)),
    );
    for (const socket of sockets) socket.send(message);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.send(frame(0, (encoder) => syncProtocol.writeSyncStep1(encoder, doc)));
    const states = [...awareness.getStates().keys()];
    if (states.length > 0) {
      socket.send(
        frame(1, (encoder) =>
          encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, states)),
        ),
      );
    }
    socket.on("message", (data: Buffer) => {
      const decoder = decoding.createDecoder(new Uint8Array(data));
      const kind = decoding.readVarUint(decoder);
      if (kind === 0) {
        const reply = encoding.createEncoder();
        encoding.writeVarUint(reply, 0);
        syncProtocol.readSyncMessage(decoder, reply, doc, socket);
        if (encoding.length(reply) > 1) socket.send(encoding.toUint8Array(reply));
      } else if (kind === 1) {
        awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), socket);
      } else if (kind === 2) {
        rounds.push(JSON.parse(decoding.readVarString(decoder)));
      }
    });
  });
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  return { doc, awareness, rounds, server, url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

function personIn(room: Room): { doc: Y.Doc; awareness: awarenessProtocol.Awareness; socket: WebSocket } {
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  const socket = new WebSocket(room.url);
  awareness.setLocalState({ user: { name: "Ada Lovelace", personId: "person_ada0001", hue: "sky" } });
  awareness.on("update", () => {
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      frame(1, (encoder) =>
        encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, [doc.clientID])),
      ),
    );
  });
  socket.on("open", () =>
    socket.send(
      frame(1, (encoder) =>
        encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, [doc.clientID])),
      ),
    ),
  );
  socket.on("message", (data: Buffer) => {
    const decoder = decoding.createDecoder(new Uint8Array(data));
    if (decoding.readVarUint(decoder) === 1) {
      awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), socket);
    }
  });
  return { doc, awareness, socket };
}

async function until(check: () => boolean, timeoutMs = 3_000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const link: StoredLink = {
  kind: "artifact",
  localId: "art_launch01",
  itemId: "itemLaunch0001",
  version: 3,
  savedAt: "2026-12-15T12:00:00.000Z",
  includeAttachments: false,
  syncError: null,
  localVersion: "4",
};

let room: Room;
let live: DriveLiveDocuments;
let stopped: string[];
let links: Map<string, StoredLink>;
let identity: string | null;
const people: WebSocket[] = [];

function roomsClient(): DocumentRoomClient {
  return {
    available: () => true,
    status: () => Promise.resolve({ ok: true, data: { identity, currentVersion: 3 } }),
    connect: () => new WebSocket(room.url),
  } as unknown as DocumentRoomClient;
}

beforeEach(async () => {
  room = await openRoom([paragraph("intro1", "Launch notes"), paragraph("venue1", "Venue")]);
  stopped = [];
  identity = "room-identity-0001";
  links = new Map([[link.localId, link]]);
  live = new DriveLiveDocuments({
    rooms: roomsClient(),
    links: {
      get: (_kind, localId) => Promise.resolve(links.get(localId) ?? null),
      put: (next) => {
        links.set(next.localId, next);
        return Promise.resolve();
      },
    },
    stopTurn: (conversationId) => stopped.push(conversationId),
    idleMs: 50,
  });
});

afterEach(async () => {
  live.close();
  for (const socket of people.splice(0)) socket.terminate();
  for (const client of room.server.clients) client.terminate();
  await new Promise<void>((resolve) => room.server.close(() => resolve()));
});

describe("the model as a participant in a document room", () => {
  it("joins the room, shows itself working, writes blocks and ends the round", async () => {
    const session = await live.open(link.localId, "conv_launch01");
    if (!session) throw new Error("no session");
    expect(session.blocks().map((block) => block.id)).toEqual(["intro1", "venue1"]);

    session.begin("Owner", 2);
    await until(() =>
      [...room.awareness.getStates().values()].some(
        (state) => (state as { work?: { label?: string } }).work?.label === "Owner",
      ),
    );
    const shown = [...room.awareness.getStates().values()][0] as { user: unknown; work: unknown };
    expect(shown.user).toEqual({ name: "Pólen", personId: "polen", hue: "honey", model: true });
    expect(shown.work).toMatchObject({ label: "Owner", done: 0, total: 2 });

    session.write([paragraph("intro1", "Launch notes for Northwind"), paragraph("venue1", "Venue")]);
    session.step(1);
    await session.end("Claude Sonnet");

    expect(documentBlocksOfRoom(room.doc)[0]?.content).toEqual([
      { type: "text", text: "Launch notes for Northwind", styles: {} },
    ]);
    expect(room.rounds).toEqual([{ phase: "start" }, { phase: "end", model: "Claude Sonnet" }]);
    await until(() => [...room.awareness.getStates().values()].every((state) => !(state as { work?: unknown }).work));
  });

  it("shows the room the cell it wrote last and clears it when the round ends", async () => {
    const session = await live.open(link.localId, "conv_launch01");
    if (!session) throw new Error("no session");
    const cellIn = () =>
      [...room.awareness.getStates().values()].map((state) => (state as { cell?: unknown }).cell).find(Boolean);
    session.begin("With contract", 1);
    session.focus({ cell: { sheetId: "sheet-1", row: 5, column: 6 } });
    await until(() => cellIn() !== undefined);
    expect(cellIn()).toEqual({ sheetId: "sheet-1", row: 5, column: 6 });
    await session.end(null);
    await until(() => cellIn() === undefined);
  });

  it("stops the turn when someone in the document presses Stop on this round", async () => {
    const ada = personIn(room);
    people.push(ada.socket);
    const session = await live.open(link.localId, "conv_launch01");
    if (!session) throw new Error("no session");
    await until(() => session.others().includes("Ada Lovelace"));
    session.begin("", 3);
    let round = "";
    await until(() => {
      for (const state of ada.awareness.getStates().values()) {
        const work = (state as { work?: { round?: string } }).work;
        if (work?.round) round = work.round;
      }
      return round !== "";
    });
    ada.awareness.setLocalStateField("stopRound", round);
    await until(() => session.stopped());
    expect(stopped).toEqual(["conv_launch01"]);
    await session.end(null);
    expect(room.rounds.at(-1)).toEqual({ phase: "end", model: "Pólen" });
  });

  it("ignores a Stop meant for another round", async () => {
    const ada = personIn(room);
    people.push(ada.socket);
    const session = await live.open(link.localId, "conv_launch01");
    if (!session) throw new Error("no session");
    session.begin("", 1);
    ada.awareness.setLocalStateField("stopRound", "another-round");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(session.stopped()).toBe(false);
    expect(stopped).toEqual([]);
    await session.end(null);
  });

  it("does not join when the copy has no Drive item or the document has no live room", async () => {
    expect(await live.open("art_unknown01", "conv_launch01")).toBeNull();
    identity = null;
    expect(await live.open(link.localId, "conv_launch01")).toBeNull();
    expect(room.server.clients.size).toBe(0);
  });

  it("marks the copy's new version as already in the Drive so it is not uploaded again", async () => {
    await live.settled(link.localId, 7);
    expect(links.get(link.localId)).toMatchObject({ localVersion: "7", version: 3 });
  });

  it("leaves the room a while after the round ends and joins again for the next one", async () => {
    const first = await live.open(link.localId, "conv_launch01");
    if (!first) throw new Error("no session");
    first.begin("", 1);
    await first.end(null);
    await until(() => room.server.clients.size === 0);
    const second = await live.open(link.localId, "conv_launch01");
    expect(second?.blocks().map((block) => block.id)).toEqual(["intro1", "venue1"]);
    expect(room.server.clients.size).toBe(1);
  });
});
