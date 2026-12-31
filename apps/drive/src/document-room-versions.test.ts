import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import {
  Design,
  HtmlDeck,
  blankDesign,
  blankHtmlDeck,
  type DocumentBlock,
  type DriveItem,
  type DriveVersion,
  type DriveVersionSummary,
  type ServiceNotification,
} from "@polen/shared";
import { documentRoomFragmentName, setDocumentRoomWidth } from "@polen/shared/document-room";
import { insertLiveLines, liveRoomState, readLiveRoom, writeLiveRoom } from "@polen/shared/live-room";
import { Workbook } from "@polen/shared/spreadsheet";
import { createDocumentRoomServer, roomApiPrefix, type DocumentRoomServer } from "./document-room-server.ts";
import { writeRoomVersion } from "./document-room-store.ts";
import { DocumentRooms, roomMessageModelRound, roomMessageSync } from "./document-rooms.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";
import { deviceHeaders } from "@polen/identity/device";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;
let rooms: DocumentRooms;
let running: DocumentRoomServer;
let origin = "";
const sent: ServiceNotification[] = [];

const text = (value: string) => [{ type: "text", text: value, styles: {} }];

function paragraph(id: string, words: string): DocumentBlock {
  return { id, type: "paragraph", props: {}, content: text(words), children: [] } as DocumentBlock;
}

async function newDocument(blocks: DocumentBlock[]): Promise<DriveItem> {
  return newFile("document", { schemaVersion: 1, blocks, layout: { width: "wide" } });
}

async function newFile(
  artifactKind: "document" | "deck" | "spreadsheet" | "design",
  content: object,
): Promise<DriveItem> {
  const bytes = new TextEncoder().encode(JSON.stringify(content));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await drive.upload("ada", sha256, bytes);
  const created = await drive.call("ada", "POST", "/items", {
    title: "Launch notes",
    parentId: null,
    manifest: {
      kind: "artifact",
      artifactKind,
      language: null,
      content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "launch.moss-doc.json" },
    },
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

function writeBlock(doc: Y.Doc, block: { id: string; words: string; mention?: { personId: string; name: string } }) {
  const fragment = doc.getXmlFragment(documentRoomFragmentName);
  let group = fragment.get(0) as Y.XmlElement | undefined;
  if (!group) {
    group = new Y.XmlElement("blockGroup");
    fragment.insert(0, [group]);
  }
  const container = new Y.XmlElement("blockContainer");
  container.setAttribute("id", block.id);
  const content = new Y.XmlElement("paragraph");
  const pieces: (Y.XmlText | Y.XmlElement)[] = [new Y.XmlText(block.words)];
  if (block.mention) {
    const mention = new Y.XmlElement("mention");
    mention.setAttribute("personId", block.mention.personId);
    mention.setAttribute("name", block.mention.name);
    pieces.push(mention);
  }
  content.insert(0, pieces);
  container.insert(0, [content]);
  group.insert(group.length, [container]);
}

function seedState(blocks: { id: string; words: string }[]): Uint8Array {
  const doc = new Y.Doc();
  for (const block of blocks) writeBlock(doc, block);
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

async function seeded(item: DriveItem): Promise<string> {
  const answer = await roomCall("ada", "POST", `/documents/${item.id}/seed`, {
    baseVersion: item.currentVersion,
    state: Buffer.from(seedState([{ id: "intro1", words: "Launch notes for Northwind" }])).toString("base64"),
  });
  expect(answer.status).toBe(200);
  return String(answer.json.identity);
}

type Client = { doc: Y.Doc; socket: WebSocket; synced: Promise<void>; closed: Promise<number> };

const openClients: Client[] = [];

function connect(who: Who, itemId: string, identity: string): Client {
  const target = `${roomApiPrefix}/documents/${itemId}/connect?identity=${identity}`;
  const socket = new WebSocket(`${origin.replace("http", "ws")}${target}`, {
    headers: { ...deviceHeaders(drive.signAs(who, "GET", target)) },
  });
  const doc = new Y.Doc();
  socket.binaryType = "nodebuffer";
  let markSynced: () => void = () => undefined;
  const synced = new Promise<void>((resolve) => (markSynced = resolve));
  doc.on("update", (update: Uint8Array, from: unknown) => {
    if (from === socket || socket.readyState !== WebSocket.OPEN) return;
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
  });
  socket.on("message", (data: Buffer) => {
    const decoder = decoding.createDecoder(new Uint8Array(data));
    if (decoding.readVarUint(decoder) !== roomMessageSync) return;
    const reply = encoding.createEncoder();
    encoding.writeVarUint(reply, roomMessageSync);
    const step = syncProtocol.readSyncMessage(decoder, reply, doc, socket);
    if (encoding.length(reply) > 1) socket.send(encoding.toUint8Array(reply));
    if (step === syncProtocol.messageYjsSyncStep2) markSynced();
  });
  const closed = new Promise<number>((resolve) => socket.on("close", (code) => resolve(code)));
  socket.on("error", () => undefined);
  const client = { doc, socket, synced, closed };
  openClients.push(client);
  return client;
}

function sendModelRound(client: Client, round: { phase: "start" } | { phase: "end"; model: string }): void {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, roomMessageModelRound);
  encoding.writeVarString(encoder, JSON.stringify(round));
  client.socket.send(encoding.toUint8Array(encoder));
}

async function until(check: () => Promise<boolean> | boolean, timeoutMs = 4_000): Promise<void> {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function untilSeen(client: Client, blockId: string): Promise<void> {
  await until(() => client.doc.getXmlFragment(documentRoomFragmentName).toString().includes(`id="${blockId}"`));
}

async function itemOf(itemId: string): Promise<DriveItem> {
  return (await drive.call("ada", "GET", `/items/${itemId}`)).json as unknown as DriveItem;
}

async function savedContent(itemId: string, number: number): Promise<unknown> {
  const version = (await drive.call("ada", "GET", `/items/${itemId}/versions/${number}`))
    .json as unknown as DriveVersion;
  if (version.manifest.kind !== "artifact") throw new Error("not an artifact");
  const file = await drive.download("ada", itemId, version.manifest.content.sha256);
  return JSON.parse(new TextDecoder().decode(file.bytes)) as unknown;
}

async function savedBlocks(itemId: string, number: number): Promise<{ blocks: DocumentBlock[]; layout?: unknown }> {
  return (await savedContent(itemId, number)) as { blocks: DocumentBlock[]; layout?: unknown };
}

async function versionsOf(itemId: string): Promise<DriveVersionSummary[]> {
  return (await drive.call("ada", "GET", `/items/${itemId}/versions`)).json.versions as DriveVersionSummary[];
}

async function start(versionDelayMs: number): Promise<void> {
  rooms = new DocumentRooms(
    drive.database,
    { saveDelayMs: 40, unloadDelayMs: 60, versionDelayMs },
    { store: drive.blobs, notifier: { send: (notice) => sent.push(notice) } },
  );
  running = createDocumentRoomServer({ ...drive.authDeps(), rooms, recheckEveryMs: 100 });
  await new Promise<void>((resolve) => running.server.listen(0, "127.0.0.1", () => resolve()));
  origin = `http://127.0.0.1:${(running.server.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await start(150);
});

afterEach(() => {
  for (const client of openClients.splice(0)) client.socket.terminate();
  sent.splice(0);
});

afterAll(async () => {
  await running.close();
  await drive.close();
});

describe("versions written by a document room", () => {
  it("saves a version a while after someone edits, keeps the file's layout and stays connected", async () => {
    const item = await newDocument([paragraph("intro1", "Launch notes for Northwind")]);
    const identity = await seeded(item);
    const grace = connect("grace", item.id, identity);
    await grace.synced;
    writeBlock(grace.doc, { id: "venue1", words: "Venue: the north hall" });
    await until(async () => (await itemOf(item.id)).currentVersion === 2);
    const saved = await savedBlocks(item.id, 2);
    expect(saved.layout).toEqual({ width: "wide" });
    expect(saved.blocks.map((block) => block.id)).toEqual(["intro1", "venue1"]);
    const [latest] = await versionsOf(item.id);
    expect(latest).toMatchObject({ number: 2, author: { id: await drive.personId("grace") } });
    expect(grace.socket.readyState).toBe(WebSocket.OPEN);
    expect((await roomCall("lin", "GET", `/documents/${item.id}`)).json).toEqual({ identity, currentVersion: 2 });
    writeBlock(grace.doc, { id: "date01", words: "Date: March 3" });
    await until(async () => (await itemOf(item.id)).currentVersion === 3);
    expect((await savedBlocks(item.id, 3)).blocks.map((block) => block.id)).toEqual(["intro1", "venue1", "date01"]);
  });

  it("writes the page width set in the room into the version", async () => {
    const item = await newDocument([paragraph("intro1", "Launch notes for Northwind")]);
    const identity = await seeded(item);
    const grace = connect("grace", item.id, identity);
    await grace.synced;
    setDocumentRoomWidth(grace.doc, "normal");
    await until(async () => (await itemOf(item.id)).currentVersion === 2);
    const normal = await savedBlocks(item.id, 2);
    expect(normal.layout).toBeUndefined();
    expect(normal.blocks.map((block) => block.id)).toEqual(["intro1"]);
    setDocumentRoomWidth(grace.doc, "wide");
    await until(async () => (await itemOf(item.id)).currentVersion === 3);
    expect((await savedBlocks(item.id, 3)).layout).toEqual({ width: "wide" });
  });

  it("saves at once when everyone leaves, under the last person who edited", async () => {
    const item = await newDocument([paragraph("intro1", "Launch notes for Northwind")]);
    const identity = await seeded(item);
    await running.close();
    await start(60_000);
    onTestFinished(async () => {
      await running.close();
      await start(150);
    });
    const ada = connect("ada", item.id, identity);
    const grace = connect("grace", item.id, identity);
    await Promise.all([ada.synced, grace.synced]);
    writeBlock(ada.doc, { id: "budget", words: "Budget: 2k" });
    await untilSeen(grace, "budget");
    writeBlock(grace.doc, { id: "venue1", words: "Venue: the north hall" });
    await untilSeen(ada, "venue1");
    expect((await itemOf(item.id)).currentVersion).toBe(1);
    ada.socket.close();
    grace.socket.close();
    await until(async () => (await itemOf(item.id)).currentVersion === 2);
    const versions = await versionsOf(item.id);
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({ number: 2, author: { id: await drive.personId("grace") } });
    expect((await savedBlocks(item.id, 2)).blocks.map((block) => block.id)).toEqual(["intro1", "budget", "venue1"]);
  });

  it("writes nothing for a viewer or when nothing changed", async () => {
    const item = await newDocument([paragraph("intro1", "Launch notes for Northwind")]);
    const identity = await seeded(item);
    const lin = connect("lin", item.id, identity);
    await lin.synced;
    writeBlock(lin.doc, { id: "note01", words: "Viewer note" });
    const grace = connect("grace", item.id, identity);
    await grace.synced;
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await itemOf(item.id)).currentVersion).toBe(1);
  });

  it("keeps an image placed in the room in the Drive, so everyone sees it and the next version carries it", async () => {
    const item = await newDocument([paragraph("intro1", "Launch notes for Northwind")]);
    const identity = await seeded(item);
    const picture = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    const sha256 = createHash("sha256").update(picture).digest("hex");
    const file = {
      id: "file_0123456789abcdef",
      blob: { sha256, size: picture.byteLength, mediaType: "image/png", name: "booth.png" },
    };
    await drive.upload("grace", sha256, picture);
    expect((await drive.call("lin", "POST", `/items/${item.id}/room-files`, { files: [file] })).status).toBe(403);
    expect((await drive.call("ada", "POST", `/items/${item.id}/room-files`, { files: [file] })).json).toEqual({
      error: "blob_missing",
    });
    const wrongId = { ...file, id: "not-a-file-id" };
    expect((await drive.call("grace", "POST", `/items/${item.id}/room-files`, { files: [wrongId] })).status).toBe(400);
    const wrongType = { ...file, blob: { ...file.blob, mediaType: "text/html" } };
    expect((await drive.call("grace", "POST", `/items/${item.id}/room-files`, { files: [wrongType] })).status).toBe(
      400,
    );
    const added = await drive.call("grace", "POST", `/items/${item.id}/room-files`, { files: [file] });
    expect(added.json).toEqual({ files: [file] });
    expect((await drive.call("lin", "GET", `/items/${item.id}/room-files`)).json).toEqual({ files: [file] });
    expect((await drive.download("lin", item.id, sha256)).bytes).toEqual(picture);

    const image = {
      id: "image1",
      type: "image",
      props: { url: `moss-file:${file.id}` },
      children: [],
    } as DocumentBlock;
    const author = {
      personId: await drive.personId("ada"),
      email: "ada@northwind.example.com",
      name: "Ada",
      deviceId: "moss-ada",
    };
    const blocks = [paragraph("intro1", "Launch notes for Northwind"), image];
    const saved = await writeRoomVersion(drive.database, drive.blobs, {
      itemId: item.id,
      identity,
      baseVersion: 1,
      author,
      blocks,
      state: new Uint8Array(),
    });
    expect(saved).toMatchObject({ kind: "saved", version: 2, manifest: { files: [file] } });
    const again = await writeRoomVersion(drive.database, drive.blobs, {
      itemId: item.id,
      identity,
      baseVersion: 2,
      author,
      blocks,
      state: new Uint8Array(),
    });
    expect(again).toEqual({ kind: "unchanged" });
  });

  it("refuses a person without write access before comparing the document", async () => {
    const item = await newDocument([paragraph("intro1", "Launch notes for Northwind")]);
    const identity = await seeded(item);
    const result = await writeRoomVersion(drive.database, drive.blobs, {
      itemId: item.id,
      identity,
      baseVersion: 1,
      author: {
        personId: await drive.personId("lin"),
        email: "lin@northwind.example.com",
        name: "Lin",
        deviceId: "moss-lin",
      },
      blocks: [paragraph("intro1", "Launch notes for Northwind")],
      state: new Uint8Array(),
    });
    expect(result).toEqual({ kind: "no_access" });
    expect((await itemOf(item.id)).currentVersion).toBe(1);
  });

  it("saves a model round as its own version made by the model, after the person's own pending edits", async () => {
    const item = await newDocument([paragraph("intro1", "Launch notes for Northwind")]);
    const identity = await seeded(item);
    const grace = connect("grace", item.id, identity);
    await grace.synced;
    writeBlock(grace.doc, { id: "own001", words: "Grace typed this" });
    await new Promise((resolve) => setTimeout(resolve, 60));
    sendModelRound(grace, { phase: "start" });
    await until(async () => (await itemOf(item.id)).currentVersion === 2);
    writeBlock(grace.doc, { id: "model1", words: "Written by the model" });
    await new Promise((resolve) => setTimeout(resolve, 60));
    sendModelRound(grace, { phase: "end", model: "Claude Sonnet" });
    await until(async () => (await itemOf(item.id)).currentVersion === 3);
    const versions = await versionsOf(item.id);
    expect(versions[0]).toMatchObject({ number: 3, madeBy: { type: "ai", model: "Claude Sonnet" } });
    expect(versions[1]).toMatchObject({ number: 2, author: { id: await drive.personId("grace") } });
    expect(versions[1]?.madeBy).not.toMatchObject({ type: "ai" });
    expect((await savedBlocks(item.id, 3)).blocks.map((block) => block.id)).toContain("model1");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await itemOf(item.id)).currentVersion).toBe(3);
  });

  it("ignores a model round from someone who can only read", async () => {
    const item = await newDocument([paragraph("intro1", "Launch notes for Northwind")]);
    const identity = await seeded(item);
    const lin = connect("lin", item.id, identity);
    await lin.synced;
    sendModelRound(lin, { phase: "start" });
    writeBlock(lin.doc, { id: "model1", words: "Written by the model" });
    sendModelRound(lin, { phase: "end", model: "Claude Sonnet" });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await itemOf(item.id)).currentVersion).toBe(1);
  });

  it("e-mails the people a version newly mentions, from the person who saved it", async () => {
    const item = await newDocument([paragraph("intro1", "Launch notes for Northwind")]);
    const identity = await seeded(item);
    const grace = connect("grace", item.id, identity);
    await grace.synced;
    writeBlock(grace.doc, {
      id: "ask001",
      words: "Can you check the venue ",
      mention: { personId: await drive.personId("ada"), name: "Ada" },
    });
    await until(() => sent.length === 1);
    expect(sent[0]).toMatchObject({
      kind: "drive_mention",
      actor: { email: "grace@northwind.example.com" },
      item: { id: item.id },
      version: 2,
      recipients: ["ada@northwind.example.com"],
    });
  });

  it("saves a deck edited live in the deck's own format, and never a deck that breaks it", async () => {
    const deck = blankHtmlDeck("s_open0001");
    const item = await newFile("deck", deck);
    const answer = await roomCall("ada", "POST", `/documents/${item.id}/seed`, {
      baseVersion: 1,
      state: Buffer.from(liveRoomState("deck", deck)).toString("base64"),
    });
    expect(answer.status).toBe(200);
    const identity = String(answer.json.identity);
    const grace = connect("grace", item.id, identity);
    await grace.synced;
    const edited: HtmlDeck = {
      ...deck,
      slides: [
        ...deck.slides,
        { id: "s_plan0001", html: "<h1>Plans</h1>", notes: "Say the price", transition: "fade" },
      ],
    };
    writeLiveRoom(grace.doc, "deck", edited);
    await until(async () => (await itemOf(item.id)).currentVersion === 2);
    expect(HtmlDeck.parse(await savedContent(item.id, 2))).toEqual(edited);
    const [latest] = await versionsOf(item.id);
    expect(latest).toMatchObject({ number: 2, author: { id: await drive.personId("grace") } });
    writeLiveRoom(grace.doc, "deck", { ...edited, slides: [{ id: "not-a-slide", html: "", notes: "" }] });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await itemOf(item.id)).currentVersion).toBe(2);
    expect(grace.socket.readyState).toBe(WebSocket.OPEN);
  });

  it("keeps which frames a design version added, redrew and removed, and nothing for a version from before", async () => {
    const first = blankDesign("f_welcome");
    const design = Design.parse({
      ...first,
      frames: [
        { ...first.frames[0]!, name: "Welcome", number: 1 },
        { ...first.frames[0]!, id: "f_account", name: "Create account", number: 2, x: 500 },
      ],
    });
    const item = await newFile("design", design);
    const answer = await roomCall("ada", "POST", `/documents/${item.id}/seed`, {
      baseVersion: 1,
      state: Buffer.from(liveRoomState("design", design)).toString("base64"),
    });
    const grace = connect("grace", item.id, String(answer.json.identity));
    await grace.synced;
    const [welcome, account] = design.frames;
    writeLiveRoom(grace.doc, "design", {
      ...design,
      frames: [
        { ...welcome!, html: "<h1>Plan a week of meals</h1>" },
        { ...account!, id: "f_plans", name: "Plans", number: 3 },
      ],
    });
    await until(async () => (await itemOf(item.id)).currentVersion === 2);
    const [latest, created] = await versionsOf(item.id);
    expect(latest?.frames).toEqual([
      { id: "f_welcome", number: 1, name: "Welcome", change: "changed" },
      { id: "f_account", number: 2, name: "Create account", change: "removed" },
      { id: "f_plans", number: 3, name: "Plans", change: "added" },
    ]);
    expect(created).not.toHaveProperty("frames");
  });

  it("saves a spreadsheet edited live with plain addresses, after a row was inserted inside a sum", async () => {
    const workbook = Workbook.parse({
      schemaVersion: 1,
      sheets: [
        {
          id: "sheet-1",
          name: "Budget",
          cells: {
            A1: { value: "Venue" },
            B1: { value: 2000 },
            A2: { value: "Lodging" },
            B2: { value: 500 },
            A3: { value: "Total" },
            B3: { formula: "=SUM(B1:B2)" },
          },
        },
      ],
    });
    const item = await newFile("spreadsheet", workbook);
    const answer = await roomCall("ada", "POST", `/documents/${item.id}/seed`, {
      baseVersion: 1,
      state: Buffer.from(liveRoomState("spreadsheet", workbook)).toString("base64"),
    });
    expect(answer.status).toBe(200);
    const grace = connect("grace", item.id, String(answer.json.identity));
    await grace.synced;
    insertLiveLines(grace.doc, "sheet-1", "rows", 1, 1);
    const edited = Workbook.parse(readLiveRoom(grace.doc)?.content);
    edited.sheets[0]!.cells.A2 = { value: "Catering" };
    edited.sheets[0]!.cells.B2 = { value: 800 };
    writeLiveRoom(grace.doc, "spreadsheet", edited);
    await until(async () => (await itemOf(item.id)).currentVersion === 2);
    const saved = Workbook.parse(await savedContent(item.id, 2));
    expect(saved.sheets[0]?.cells).toEqual({
      A1: { value: "Venue" },
      B1: { value: 2000 },
      A2: { value: "Catering" },
      B2: { value: 800 },
      A3: { value: "Lodging" },
      B3: { value: 500 },
      A4: { value: "Total" },
      B4: { formula: "=SUM(B1:B3)" },
    });
  });

  it("stops and closes the room when someone restores an older version first", async () => {
    const item = await newDocument([paragraph("intro1", "Launch notes for Northwind")]);
    const bytes = new TextEncoder().encode(
      JSON.stringify({ schemaVersion: 1, blocks: [paragraph("intro1", "Other")] }),
    );
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const second = await drive.call("ada", "POST", `/items/${item.id}/versions`, {
      baseVersion: 1,
      manifest: {
        kind: "artifact",
        artifactKind: "document",
        language: null,
        content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "launch.moss-doc.json" },
      },
    });
    expect(second.status).toBe(201);
    const identity = await seeded({ ...item, currentVersion: 2 });
    const grace = connect("grace", item.id, identity);
    await grace.synced;
    const restored = await drive.call("ada", "POST", `/items/${item.id}/versions/1/restore`, { baseVersion: 2 });
    expect(restored.status).toBe(201);
    writeBlock(grace.doc, { id: "late01", words: "Too late" });
    expect(await grace.closed).toBe(4409);
    expect((await itemOf(item.id)).currentVersion).toBe(3);
  });
});
