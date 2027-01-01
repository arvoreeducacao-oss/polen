import { describe, expect, it } from "vitest";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as Y from "yjs";
import type { DocumentBlock, DocumentTable } from "@polen/shared";
import {
  DocumentRoomConnection,
  modelWorkFrom,
  roomFragmentName,
  roomStateOf,
  roomUserFrom,
  roomUserOf,
  type RoomEnd,
  type RoomLink,
} from "./document-room.ts";

const text = (value: string) => [{ type: "text" as const, text: value, styles: {} }];

function launchTasks(): DocumentBlock[] {
  const table: DocumentTable = {
    type: "tableContent",
    headerRows: 1,
    columns: [
      { type: "text", header: "Task" },
      { type: "option", header: "Status", options: [{ id: "todo01", label: "To do", color: "sky" }] },
    ],
    rows: [{ cells: [text("Task"), text("Status")] }, { cells: [text("Write the brief"), text("To do")] }],
    rowIds: ["head01", "brief1"],
  };
  return [
    { id: "intro", type: "paragraph", props: {}, content: text("Launch tasks for Northwind"), children: [] },
    { id: "tasks", type: "table", props: {}, content: table, children: [] },
  ] as unknown as DocumentBlock[];
}

class FakeSocket {
  readyState: number = WebSocket.CONNECTING;
  binaryType = "arraybuffer";
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  readonly url: string;
  private readonly room: FakeRoom;
  constructor(url: string, room: FakeRoom) {
    this.url = url;
    this.room = room;
  }
  send(data: Uint8Array): void {
    this.room.receive(this, data);
  }
  close(): void {
    this.end(1000);
  }
  deliver(data: Uint8Array): void {
    const copy = data.slice().buffer;
    queueMicrotask(() => this.onmessage?.({ data: copy } as MessageEvent));
  }
  end(code: number): void {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    this.room.sockets.delete(this);
    queueMicrotask(() => this.onclose?.({ code } as CloseEvent));
  }
}

class FakeRoom {
  readonly doc = new Y.Doc();
  readonly sockets = new Set<FakeSocket>();
  readonly urls: string[] = [];
  down = false;

  constructor(state: Uint8Array) {
    Y.applyUpdate(this.doc, state);
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeUpdate(encoder, update);
      for (const socket of this.sockets) if (socket !== origin) socket.deliver(encoding.toUint8Array(encoder));
    });
  }

  connect(url: string): WebSocket {
    this.urls.push(url);
    const socket = new FakeSocket(url, this);
    this.sockets.add(socket);
    queueMicrotask(() => {
      socket.readyState = WebSocket.OPEN;
      socket.onopen?.();
      if (this.down) {
        socket.end(1011);
        return;
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeSyncStep1(encoder, this.doc);
      socket.deliver(encoding.toUint8Array(encoder));
    });
    return socket as unknown as WebSocket;
  }

  receive(socket: FakeSocket, data: Uint8Array): void {
    if (this.down) return;
    const decoder = decoding.createDecoder(data);
    if (decoding.readVarUint(decoder) !== 0) return;
    const reply = encoding.createEncoder();
    encoding.writeVarUint(reply, 0);
    syncProtocol.readSyncMessage(decoder, reply, this.doc, socket);
    if (encoding.length(reply) > 1) socket.deliver(encoding.toUint8Array(reply));
  }
}

function join(
  room: FakeRoom,
  events: { links: RoomLink[]; ends: RoomEnd[] },
  tickets = { count: 0 },
  onSynced?: () => void,
) {
  const connection = new DocumentRoomConnection({
    ticket: async () => `ticket-${++tickets.count}`,
    socketUrl: (ticket) => `wss://polen.northwind.example.com/api/drive/room-socket?ticket=${ticket}`,
    onLink: (link) => events.links.push(link),
    onEnd: (end) => events.ends.push(end),
    onSynced,
    createSocket: (url) => room.connect(url),
    retryMs: () => 1,
  });
  connection.start();
  return connection;
}

async function until(check: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !check(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(check()).toBe(true);
}

describe("the state a document room starts from", () => {
  it("carries every block, each row's id and each typed column on its header cell", () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, roomStateOf(launchTasks()));
    const xml = doc.getXmlFragment(roomFragmentName).toString();
    expect(xml).toContain("Launch tasks for Northwind");
    expect(xml).toContain('rowId="head01"');
    expect(xml).toContain('rowId="brief1"');
    expect(xml).toContain("todo01");
    expect(xml).not.toMatch(/rows="head01/);
  });
});

describe("a connection to a document room", () => {
  it("brings two windows to the same text", async () => {
    const room = new FakeRoom(roomStateOf(launchTasks()));
    const events = { links: [] as RoomLink[], ends: [] as RoomEnd[] };
    const ada = join(room, events);
    const grace = join(room, events);
    await until(() => grace.fragment.toString().includes("Write the brief"));
    ada.doc.transact(() => {
      const paragraph = new Y.XmlElement("paragraph");
      paragraph.insert(0, [new Y.XmlText("Order lunch")]);
      ada.fragment.insert(ada.fragment.length, [paragraph]);
    });
    await until(() => grace.fragment.toString().includes("Order lunch"));
    expect(room.doc.getXmlFragment(roomFragmentName).toString()).toContain("Order lunch");
    expect(events.links).toContain("live");
    ada.stop();
    grace.stop();
  });

  it("says once that the whole document arrived, and only when its text is there", async () => {
    const room = new FakeRoom(roomStateOf(launchTasks()));
    const arrived: string[] = [];
    const tickets = { count: 0 };
    const ada = join(room, { links: [], ends: [] }, tickets, () => arrived.push(ada.fragment.toString()));
    await until(() => arrived.length === 1);
    expect(arrived[0]).toContain("Write the brief");
    for (const socket of room.sockets) socket.end(1006);
    await until(() => tickets.count === 2 && room.sockets.size === 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(arrived).toHaveLength(1);
    ada.stop();
  });

  it("asks for a new ticket after a drop and stops for good when the room starts over", async () => {
    const room = new FakeRoom(roomStateOf(launchTasks()));
    const events = { links: [] as RoomLink[], ends: [] as RoomEnd[] };
    const tickets = { count: 0 };
    const ada = join(room, events, tickets);
    await until(() => ada.fragment.toString().includes("Write the brief"));
    for (const socket of room.sockets) socket.end(1006);
    await until(() => tickets.count === 2 && room.sockets.size === 1);
    expect(events.links).toContain("offline");
    for (const socket of room.sockets) socket.end(4410);
    await until(() => events.ends.length === 1);
    expect(events.ends).toEqual(["start_over"]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tickets.count).toBe(2);
    expect(room.urls).toEqual([
      "wss://polen.northwind.example.com/api/drive/room-socket?ticket=ticket-1",
      "wss://polen.northwind.example.com/api/drive/room-socket?ticket=ticket-2",
    ]);
    ada.stop();
  });
});

describe("a room that is down behind an open socket", () => {
  it("stays offline and waits longer each time until the room answers again", async () => {
    const room = new FakeRoom(roomStateOf(launchTasks()));
    room.down = true;
    const links: RoomLink[] = [];
    const attempts: number[] = [];
    const ada = new DocumentRoomConnection({
      ticket: async () => "ticket",
      socketUrl: (ticket) => `wss://polen.northwind.example.com/api/drive/room-socket?ticket=${ticket}`,
      onLink: (link) => links.push(link),
      onEnd: () => undefined,
      createSocket: (url) => room.connect(url),
      retryMs: (attempt) => {
        attempts.push(attempt);
        return 1;
      },
    });
    ada.start();
    await until(() => attempts.length >= 4);
    expect(links).not.toContain("live");
    expect(attempts.slice(0, 4)).toEqual([1, 2, 3, 4]);
    room.down = false;
    await until(() => links.at(-1) === "live");
    ada.stop();
  });
});

describe("writing while the connection is down", () => {
  it("keeps the text as pending and sends it when the person tries again", async () => {
    const room = new FakeRoom(roomStateOf(launchTasks()));
    const pending: boolean[] = [];
    const links: RoomLink[] = [];
    const ada = new DocumentRoomConnection({
      ticket: async () => "ticket",
      socketUrl: (ticket) => `wss://polen.northwind.example.com/api/drive/room-socket?ticket=${ticket}`,
      onLink: (link) => links.push(link),
      onEnd: () => undefined,
      onPending: (value) => pending.push(value),
      createSocket: (url) => room.connect(url),
      retryMs: () => 60_000,
    });
    ada.start();
    await until(() => ada.fragment.toString().includes("Write the brief"));
    for (const socket of room.sockets) socket.end(1006);
    await until(() => links.at(-1) === "offline");
    ada.doc.transact(() => {
      const paragraph = new Y.XmlElement("paragraph");
      paragraph.insert(0, [new Y.XmlText("Order lunch")]);
      ada.fragment.insert(ada.fragment.length, [paragraph]);
    });
    expect(pending).toEqual([true]);
    expect(room.doc.getXmlFragment(roomFragmentName).toString()).not.toContain("Order lunch");
    ada.retryNow();
    await until(() => room.doc.getXmlFragment(roomFragmentName).toString().includes("Order lunch"));
    await until(() => pending.at(-1) === false);
    ada.stop();
  });
});

describe("the people in a document room", () => {
  it("gives each person the same color in every window and reads only well-formed peers", () => {
    const ada = roomUserOf("ada01234567890123456789", "Ada Park");
    expect(roomUserOf("ada01234567890123456789", "Ada")).toMatchObject({ hue: ada.hue, color: ada.color });
    expect(roomUserFrom({ user: ada })).toEqual(ada);
    expect(roomUserFrom({ user: { ...ada, hue: "url(evil)" } })).toBeNull();
    expect(roomUserFrom({ user: { name: "Grace" } })).toBeNull();
    expect(roomUserFrom(null)).toBeNull();
  });

  it("reads the model as a participant in honey and what it is working on, and nothing from a person", () => {
    const model = { name: "Pólen", personId: "polen", hue: "honey", model: true };
    expect(roomUserFrom({ user: model })).toEqual({
      name: "Pólen",
      personId: "polen",
      hue: "honey",
      color: "#ffc21a",
      model: true,
    });
    const work = { round: "round-0001", label: "Owner", done: 2, total: 4 };
    expect(modelWorkFrom({ user: model, work })).toEqual(work);
    expect(modelWorkFrom({ user: model, work: { ...work, done: 9 } })).toMatchObject({ done: 4 });
    expect(modelWorkFrom({ user: model, work: null })).toBeNull();
    expect(modelWorkFrom({ user: model, work: { ...work, total: 0 } })).toBeNull();
    expect(modelWorkFrom({ user: roomUserOf("ada01234567890123456789", "Ada Park"), work })).toBeNull();
    expect(roomUserFrom({ user: { ...model, model: "yes" } })).toBeNull();
  });
});
