import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { blankHtmlDeck, type DriveItem, type DriveManifest } from "@polen/shared";
import { emptyWorkbook } from "@polen/shared/spreadsheet";
import { emptyBoardScene } from "@polen/shared/board";
import { liveRoomState } from "@polen/shared/live-room";
import { createDocumentRoomServer, roomApiPrefix, type DocumentRoomServer } from "./document-room-server.ts";
import { DocumentRooms, roomCloseCodes, roomMessageAwareness, roomMessageSync } from "./document-rooms.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";
import { deviceHeaders } from "@polen/identity/device";

type Who = "ada" | "grace" | "lin" | "rita";

let drive: TestDrive;
let rooms: DocumentRooms;
let running: DocumentRoomServer;
let origin = "";

const fragmentName = "prosemirror";

async function stored(
  who: Who,
  text: string,
  artifactKind: "document" | "markdown" | "spreadsheet" | "board" = "document",
): Promise<DriveManifest> {
  const bytes = new TextEncoder().encode(text);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await drive.upload(who, sha256, bytes);
  return {
    kind: "artifact",
    artifactKind,
    language: null,
    content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "plan.moss-doc.json" },
  };
}

async function newDocument(
  title: string,
  artifactKind: "document" | "markdown" | "spreadsheet" | "board" = "document",
): Promise<DriveItem> {
  const created = await drive.call("ada", "POST", "/items", {
    title,
    parentId: null,
    manifest: await stored("ada", `{"title":"${title}"}`, artifactKind),
  });
  const item = created.json as DriveItem;
  for (const [who, role] of [
    ["grace", "editor"],
    ["lin", "viewer"],
  ] as const) {
    await drive.call("ada", "PUT", `/items/${item.id}/grants`, {
      principal: { kind: "person", id: await drive.personId(who) },
      role,
    });
  }
  return item;
}

function seedState(text: string): Uint8Array {
  const doc = new Y.Doc();
  const paragraph = new Y.XmlElement("paragraph");
  paragraph.insert(0, [new Y.XmlText(text)]);
  doc.getXmlFragment(fragmentName).insert(0, [paragraph]);
  return Y.encodeStateAsUpdate(doc);
}

async function roomCall(who: Who, method: "GET" | "POST", path: string, payload?: unknown) {
  const target = `${roomApiPrefix}${path}`;
  const body = payload === undefined ? "" : JSON.stringify(payload);
  const response = await fetch(`${origin}${target}`, {
    method,
    ...(body ? { body } : {}),
    headers: { "content-type": "application/json", ...deviceHeaders(drive.signAs(who, method, target, body)) },
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

async function seeded(item: DriveItem, text = "Launch checklist for Northwind"): Promise<string> {
  const answer = await roomCall("ada", "POST", `/documents/${item.id}/seed`, {
    baseVersion: item.currentVersion,
    state: Buffer.from(seedState(text)).toString("base64"),
  });
  expect(answer.status).toBe(200);
  return String(answer.json.identity);
}

type Client = {
  doc: Y.Doc;
  socket: WebSocket;
  closed: Promise<number>;
  text: () => string;
  write: (text: string) => void;
};

const openClients: Client[] = [];

function connect(who: Who, itemId: string, identity: string, signed = true): Client {
  const target = `${roomApiPrefix}/documents/${itemId}/connect?identity=${identity}`;
  const socket = new WebSocket(`${origin.replace("http", "ws")}${target}`, {
    headers: signed ? { ...deviceHeaders(drive.signAs(who, "GET", target)) } : {},
  });
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  socket.binaryType = "nodebuffer";
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin === socket || socket.readyState !== WebSocket.OPEN) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, roomMessageSync);
    syncProtocol.writeUpdate(encoder, update);
    socket.send(encoding.toUint8Array(encoder));
  });
  socket.on("open", () => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, roomMessageSync);
    syncProtocol.writeSyncStep1(encoder, doc);
    socket.send(encoding.toUint8Array(encoder));
    const step2 = encoding.createEncoder();
    encoding.writeVarUint(step2, roomMessageSync);
    syncProtocol.writeSyncStep2(step2, doc);
    socket.send(encoding.toUint8Array(step2));
  });
  socket.on("message", (data: Buffer) => {
    const decoder = decoding.createDecoder(new Uint8Array(data));
    const kind = decoding.readVarUint(decoder);
    if (kind === roomMessageSync) {
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, roomMessageSync);
      syncProtocol.readSyncMessage(decoder, reply, doc, socket);
      if (encoding.length(reply) > 1) socket.send(encoding.toUint8Array(reply));
    } else if (kind === roomMessageAwareness) {
      awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), socket);
    }
  });
  const closed = new Promise<number>((resolve) => socket.on("close", (code) => resolve(code)));
  socket.on("error", () => undefined);
  const client: Client = {
    doc,
    socket,
    closed,
    text: () => doc.getXmlFragment(fragmentName).toString(),
    write: (text) => {
      const paragraph = new Y.XmlElement("paragraph");
      paragraph.insert(0, [new Y.XmlText(text)]);
      const fragment = doc.getXmlFragment(fragmentName);
      fragment.insert(fragment.length, [paragraph]);
    },
  };
  openClients.push(client);
  return client;
}

async function until(check: () => boolean, timeoutMs = 3_000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function start(): Promise<void> {
  rooms = new DocumentRooms(drive.database, { saveDelayMs: 50, unloadDelayMs: 50 });
  running = createDocumentRoomServer({ ...drive.authDeps(), rooms, recheckEveryMs: 100 });
  await new Promise<void>((resolve) => running.server.listen(0, "127.0.0.1", () => resolve()));
  origin = `http://127.0.0.1:${(running.server.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rita"]);
  for (const who of ["ada", "grace", "lin", "rita"] as const) await drive.personId(who);
  await start();
});

afterEach(() => {
  for (const client of openClients.splice(0)) client.socket.terminate();
});

afterAll(async () => {
  await running.close();
  await drive.close();
});

describe("seeding a document room", () => {
  it("is seeded once from the current version, and refuses a stale version or a second seed", async () => {
    const item = await newDocument("Launch tasks");
    expect((await roomCall("grace", "GET", `/documents/${item.id}`)).json).toEqual({
      identity: null,
      currentVersion: 1,
    });
    const stale = await roomCall("ada", "POST", `/documents/${item.id}/seed`, {
      baseVersion: 2,
      state: Buffer.from(seedState("Old")).toString("base64"),
    });
    expect(stale).toEqual({ status: 409, json: { error: "version_conflict" } });
    const identity = await seeded(item);
    expect((await roomCall("lin", "GET", `/documents/${item.id}`)).json).toEqual({ identity, currentVersion: 1 });
    const again = await roomCall("grace", "POST", `/documents/${item.id}/seed`, {
      baseVersion: 1,
      state: Buffer.from(seedState("Duplicate")).toString("base64"),
    });
    expect(again).toEqual({ status: 409, json: { error: "room_exists" } });
  });

  it("is refused for a viewer, a stranger, an empty state and an item that is not a document", async () => {
    const item = await newDocument("Venue options");
    const state = Buffer.from(seedState("Venue")).toString("base64");
    expect((await roomCall("lin", "POST", `/documents/${item.id}/seed`, { baseVersion: 1, state })).status).toBe(403);
    expect((await roomCall("rita", "POST", `/documents/${item.id}/seed`, { baseVersion: 1, state })).status).toBe(404);
    const empty = Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())).toString("base64");
    expect((await roomCall("ada", "POST", `/documents/${item.id}/seed`, { baseVersion: 1, state: empty })).status).toBe(
      400,
    );
    const notes = await newDocument("Venue notes", "markdown");
    expect((await roomCall("ada", "GET", `/documents/${notes.id}`)).status).toBe(404);
  });

  it("opens a room for a board only from a board, and never lets a document room hold a board", async () => {
    const map = await newDocument("Venue map", "board");
    const seed = async (item: DriveItem, state: Uint8Array) =>
      (
        await roomCall("ada", "POST", `/documents/${item.id}/seed`, {
          baseVersion: 1,
          state: Buffer.from(state).toString("base64"),
        })
      ).status;
    expect(await seed(map, seedState("Map"))).toBe(400);
    expect(await seed(map, liveRoomState("deck", blankHtmlDeck("s_open0001")))).toBe(400);
    expect(
      await seed(map, liveRoomState("board", { ...emptyBoardScene(), elements: [{ id: "x", type: "oval" }] })),
    ).toBe(400);
    expect(await seed(map, liveRoomState("board", emptyBoardScene()))).toBe(200);
    const plan = await newDocument("Venue plan");
    expect(await seed(plan, liveRoomState("board", emptyBoardScene()))).toBe(400);
  });

  it("tells the current version of a spreadsheet, and opens its room only from a spreadsheet", async () => {
    const sheet = await newDocument("Venue budget", "spreadsheet");
    expect((await roomCall("lin", "GET", `/documents/${sheet.id}`)).json).toEqual({
      identity: null,
      currentVersion: 1,
    });
    const seed = async (state: Uint8Array) =>
      (
        await roomCall("ada", "POST", `/documents/${sheet.id}/seed`, {
          baseVersion: 1,
          state: Buffer.from(state).toString("base64"),
        })
      ).status;
    expect(await seed(seedState("Budget"))).toBe(400);
    expect(await seed(liveRoomState("board", emptyBoardScene()))).toBe(400);
    expect(await seed(liveRoomState("spreadsheet", emptyWorkbook()))).toBe(200);
  });
});

describe("editing in a document room", () => {
  it("brings two editors to the same text and keeps it after the room closes", async () => {
    const item = await newDocument("Launch day");
    const identity = await seeded(item, "Book the room");
    const ada = connect("ada", item.id, identity);
    const grace = connect("grace", item.id, identity);
    await until(() => ada.text().includes("Book the room") && grace.text().includes("Book the room"));
    ada.write("Write the brief");
    grace.write("Order lunch");
    await until(
      () => ada.text() === grace.text() && ada.text().includes("Order lunch") && ada.text().includes("brief"),
    );
    ada.socket.close();
    grace.socket.close();
    await Promise.all([ada.closed, grace.closed]);
    await until(() => !rooms.isLoaded(item.id));
    const later = connect("lin", item.id, identity);
    await until(() => later.text().includes("Order lunch") && later.text().includes("Write the brief"));
  });

  it("sends a viewer every change but drops the viewer's own", async () => {
    const item = await newDocument("Guest list");
    const identity = await seeded(item, "Northwind team");
    const ada = connect("ada", item.id, identity);
    const lin = connect("lin", item.id, identity);
    await until(() => lin.text().includes("Northwind team") && ada.text().includes("Northwind team"));
    lin.write("Uninvited line");
    ada.write("Partners");
    await until(() => lin.text().includes("Partners"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(ada.text()).not.toContain("Uninvited line");
  });

  it("closes a connection that holds another room's identity or reaches a room never seeded", async () => {
    const item = await newDocument("Budget");
    const identity = await seeded(item);
    const ada = connect("ada", item.id, identity);
    await until(() => ada.text().length > 0);
    const wrong = connect("grace", item.id, "AAAAAAAAAAAAAAAA");
    expect(await wrong.closed).toBe(roomCloseCodes.changed);
    const fresh = await newDocument("Budget draft");
    const early = connect("ada", fresh.id, "AAAAAAAAAAAAAAAA");
    expect(await early.closed).toBe(roomCloseCodes.notSeeded);
  });

  it("refuses a connection without a signed caller", async () => {
    const item = await newDocument("Signage");
    const identity = await seeded(item);
    const anonymous = connect("ada", item.id, identity, false);
    expect(await anonymous.closed).toBe(1006);
  });

  it("closes the connection of someone who lost access", async () => {
    const item = await newDocument("Seating plan");
    const identity = await seeded(item);
    const grace = connect("grace", item.id, identity);
    await until(() => grace.text().length > 0);
    await drive.call("ada", "PUT", `/items/${item.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("grace") },
      role: null,
    });
    expect(await grace.closed).toBe(roomCloseCodes.accessLost);
  });

  it("refuses a version from outside the room while it is open, but not a restore", async () => {
    const item = await newDocument("Run of show");
    const second = await drive.call("ada", "POST", `/items/${item.id}/versions`, {
      baseVersion: 1,
      manifest: await stored("ada", '{"title":"Run of show v2"}'),
    });
    expect(second.status).toBe(201);
    const identity = await seeded({ ...item, currentVersion: 2 });
    const grace = connect("grace", item.id, identity);
    await until(() => grace.text().length > 0);
    const copy = await drive.call("grace", "POST", `/items/${item.id}/versions`, {
      baseVersion: 2,
      manifest: await stored("grace", '{"title":"Run of show from a copy"}'),
    });
    expect(copy).toMatchObject({ status: 409, json: { error: "room_live" } });
    const stale = await drive.call("grace", "POST", `/items/${item.id}/versions`, {
      baseVersion: 1,
      manifest: await stored("grace", '{"title":"Run of show from an old copy"}'),
    });
    expect(stale).toMatchObject({ status: 409, json: { error: "room_live" } });
    const otherKind = await drive.call("grace", "POST", `/items/${item.id}/versions`, {
      baseVersion: 2,
      manifest: await stored("grace", "# Run of show", "markdown"),
    });
    expect(otherKind).toMatchObject({ status: 409, json: { error: "room_live" } });
    const restored = await drive.call("ada", "POST", `/items/${item.id}/versions/1/restore`, { baseVersion: 2 });
    expect(restored.status).toBe(201);
    expect(await grace.closed).toBe(roomCloseCodes.outdated);
    expect((await roomCall("grace", "GET", `/documents/${item.id}`)).json).toEqual({
      identity: null,
      currentVersion: 3,
    });
    const afterRestore = await drive.call("grace", "POST", `/items/${item.id}/versions`, {
      baseVersion: 3,
      manifest: await stored("grace", '{"title":"Run of show v4"}'),
    });
    expect(afterRestore.status).toBe(201);
  });
});

describe("stopping the room service", () => {
  it("saves every change it received before it stops", async () => {
    const item = await newDocument("Thank-you notes");
    const identity = await seeded(item, "Notes");
    const ada = connect("ada", item.id, identity);
    await until(() => ada.text().includes("Notes"));
    for (let line = 1; line <= 9; line += 1) ada.write(`Line ${line}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await running.close();
    expect(await ada.closed).toBe(roomCloseCodes.restart);
    await start();
    const back = connect("grace", item.id, identity);
    await until(() => back.text().includes("Line 9"));
    expect(back.text().match(/Line \d/g)).toHaveLength(9);
  });
});
