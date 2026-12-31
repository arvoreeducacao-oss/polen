import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { DeviceCallVerifier } from "@polen/identity/device";
import { postgresNonceStore } from "@polen/service";
import { driveAppInternalAuthorizePath, type DocumentBlock, type DriveItem, type DriveVersion } from "@polen/shared";
import { documentBlocksOfRoom, patchDocumentRoom, writeDocumentBlocksToRoom } from "@polen/shared/document-room";
import type { DriveCaller } from "./auth.ts";
import { createDocumentRoomServer, type DocumentRoomServer } from "./document-room-server.ts";
import { DocumentRooms, roomMessageSync, type RoomPeer } from "./document-rooms.ts";
import { RoomAgentClient, roomAgentPath } from "./room-agent.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let rooms: DocumentRooms;
let running: DocumentRoomServer;
let client: RoomAgentClient;
let origin = "";
let caller: DriveCaller;
const key = randomBytes(32);

const paragraph = (id: string, words: string): DocumentBlock =>
  ({
    id,
    type: "paragraph",
    props: {},
    content: [{ type: "text", text: words, styles: {} }],
    children: [],
  }) as DocumentBlock;

const contentOf = (blocks: DocumentBlock[]) => JSON.stringify({ schemaVersion: 1, blocks });

async function newDocument(blocks: DocumentBlock[]): Promise<DriveItem> {
  const bytes = new TextEncoder().encode(contentOf(blocks));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await drive.upload("ada", sha256, bytes);
  const created = await drive.call("ada", "POST", "/items", {
    title: "Review notes",
    parentId: null,
    manifest: {
      kind: "artifact",
      artifactKind: "document",
      language: null,
      content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "review.moss-doc.json" },
    },
  });
  const item = created.json as DriveItem;
  await drive.call("ada", "PUT", `/items/${item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "editor",
  });
  return item;
}

async function seedRoom(item: DriveItem, blocks: DocumentBlock[]): Promise<string> {
  const doc = new Y.Doc();
  writeDocumentBlocksToRoom(doc, blocks);
  const identity = randomBytes(12).toString("base64url");
  await drive.database.query(
    "INSERT INTO document_rooms (item_id, identity, state, base_version) VALUES ($1, $2, $3, $4)",
    [item.id, identity, Y.encodeStateAsUpdate(doc), item.currentVersion],
  );
  return identity;
}

type Editor = { doc: Y.Doc; closes: number[]; leave: () => void };

async function join(itemId: string, identity: string): Promise<Editor> {
  const doc = new Y.Doc();
  const closes: number[] = [];
  let receive: (message: Uint8Array) => void = () => undefined;
  const peer: RoomPeer = {
    send: (message) => {
      const decoder = decoding.createDecoder(message);
      if (decoding.readVarUint(decoder) !== roomMessageSync) return;
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, roomMessageSync);
      syncProtocol.readSyncMessage(decoder, reply, doc, peer);
      if (encoding.length(reply) > 1) receive(encoding.toUint8Array(reply));
    },
    close: (code) => closes.push(code),
  };
  doc.on("update", (update: Uint8Array, from: unknown) => {
    if (from === peer) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, roomMessageSync);
    syncProtocol.writeUpdate(encoder, update);
    receive(encoding.toUint8Array(encoder));
  });
  const membership = await rooms.join(itemId, identity, peer, caller);
  receive = membership.receive;
  const hello = encoding.createEncoder();
  encoding.writeVarUint(hello, roomMessageSync);
  syncProtocol.writeSyncStep1(hello, doc);
  receive(encoding.toUint8Array(hello));
  return { doc, closes, leave: membership.leave };
}

async function until(check: () => Promise<boolean> | boolean, timeoutMs = 4_000): Promise<void> {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function savedBlocks(itemId: string, number: number): Promise<string[]> {
  const version = (await drive.call("ada", "GET", `/items/${itemId}/versions/${number}`))
    .json as unknown as DriveVersion;
  if (version.manifest.kind !== "artifact") throw new Error("not an artifact");
  const file = await drive.download("ada", itemId, version.manifest.content.sha256);
  const parsed = JSON.parse(new TextDecoder().decode(file.bytes)) as { blocks: DocumentBlock[] };
  return parsed.blocks.map((block) => block.id);
}

const idsOf = (doc: Y.Doc) => documentBlocksOfRoom(doc).map((block) => block.id);

beforeAll(async () => {
  const forwarded: typeof fetch = (input, init) => fetch(String(input).replace("http://rooms.test", origin), init);
  drive = await openTestDrive(["ada", "grace"], {
    rooms: new RoomAgentClient({ url: "http://rooms.test", key, fetch: forwarded }),
  });
  const graceId = await drive.personId("grace");
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  caller = { personId: graceId, email: "grace@northwind.example.com", name: "grace", deviceId: "computer:grace" };
  rooms = new DocumentRooms(
    drive.database,
    { saveDelayMs: 40, unloadDelayMs: 60_000, versionDelayMs: 60_000 },
    { store: drive.blobs, notifier: { send: () => undefined } },
  );
  running = createDocumentRoomServer({
    ...drive.authDeps(),
    rooms,
    recheckEveryMs: 100,
    serviceCalls: new DeviceCallVerifier({
      keyFor: (device) => (device.kind === "service" && device.name === "drive" ? key : null),
      firstUse: postgresNonceStore(drive.database),
    }),
  });
  await new Promise<void>((resolve) => running.server.listen(0, "127.0.0.1", () => resolve()));
  origin = `http://127.0.0.1:${(running.server.address() as AddressInfo).port}`;
  client = new RoomAgentClient({ url: origin, key });
});

afterAll(async () => {
  await running.close();
  await drive.close();
});

const redirectUri = "http://localhost:33418/callback";

async function appToken(who: string): Promise<string> {
  const registered = await drive.raw("/drive/apps/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [redirectUri], client_name: "Claude Code" }),
  });
  const clientId = String(((await registered.json()) as Record<string, unknown>).client_id);
  const verifier = randomBytes(32).toString("base64url");
  const authorized = await drive.fromGateway(driveAppInternalAuthorizePath, {
    person: { sub: `sub-${who}`, email: `${who}@northwind.example.com`, name: who },
    params: {
      clientId,
      redirectUri,
      responseType: "code",
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
      codeChallengeMethod: "S256",
      scope: "drive:read drive:write offline_access",
      resource: null,
    },
    decision: "allow",
  });
  const exchanged = await drive.raw("/drive/apps/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: String(authorized.json.code),
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    }).toString(),
  });
  return String(((await exchanged.json()) as Record<string, unknown>).access_token);
}

describe("an AI tool saving through the room that holds the document", () => {
  it("lands in the running room without kicking editors or losing what they typed", async () => {
    const original = [paragraph("intro1", "Review notes")];
    const item = await newDocument(original);
    const identity = await seedRoom(item, original);
    const editor = await join(item.id, identity);
    await until(() => idsOf(editor.doc).length === 1);
    patchDocumentRoom(editor.doc, [...original, paragraph("typed1", "Typed while the AI saves")]);

    const outcome = await client.save(caller, item.id, {
      baseVersion: 1,
      content: contentOf([...original, paragraph("agent1", "Row added by the AI")]),
      model: "Claude Code",
    });
    expect(outcome).toEqual({ kind: "applied", saved: true });

    await until(() => idsOf(editor.doc).includes("agent1"));
    expect(idsOf(editor.doc).sort()).toEqual(["agent1", "intro1", "typed1"]);
    const current = (await drive.call("ada", "GET", `/items/${item.id}`)).json as unknown as DriveItem;
    expect((await savedBlocks(item.id, current.currentVersion)).sort()).toEqual(["agent1", "intro1", "typed1"]);
    const versions = (await drive.call("ada", "GET", `/items/${item.id}/versions`)).json.versions as {
      madeBy: { type: string };
    }[];
    expect(versions[0]?.madeBy.type).toBe("ai");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(editor.closes).toEqual([]);
    editor.leave();
  });

  it("mentions a person written by name in an edit, while an editor types", async () => {
    const original = [paragraph("intro1", "Review notes")];
    const item = await newDocument(original);
    const identity = await seedRoom(item, original);
    const editor = await join(item.id, identity);
    await until(() => idsOf(editor.doc).length === 1);
    patchDocumentRoom(editor.doc, [...original, paragraph("typed1", "Typed while the AI saves")]);

    const outcome = await client.save(caller, item.id, {
      baseVersion: 1,
      edit: { kind: "document", operations: [{ type: "append", markdown: "Owner: @[ada]" }] },
      model: "Claude Code",
    });
    expect(outcome).toEqual({ kind: "applied", saved: true });

    const adaId = await drive.personId("ada");
    await until(() => documentBlocksOfRoom(editor.doc).length === 3);
    const blocks = documentBlocksOfRoom(editor.doc);
    expect(blocks.map((block) => block.id).slice(0, 2)).toEqual(["intro1", "typed1"]);
    expect(blocks[2]?.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "mention", props: expect.objectContaining({ personId: adaId }) }),
      ]),
    );
    editor.leave();
  });

  it("refuses a block a person changed in the room, and changes nothing", async () => {
    const original = [paragraph("intro1", "Review notes")];
    const item = await newDocument(original);
    const identity = await seedRoom(item, original);
    const editor = await join(item.id, identity);
    await until(() => idsOf(editor.doc).length === 1);
    patchDocumentRoom(editor.doc, [paragraph("intro1", "Review notes, edited")]);
    await expect(
      client.save(caller, item.id, { baseVersion: 1, content: contentOf([paragraph("intro1", "By the AI")]) }),
    ).rejects.toMatchObject({ code: "version_conflict" });
    editor.leave();
  });

  it("saves content past a million characters, as large as the editor can hold", async () => {
    const original = [paragraph("intro1", "Review notes")];
    const item = await newDocument(original);
    const identity = await seedRoom(item, original);
    const editor = await join(item.id, identity);
    await until(() => idsOf(editor.doc).length === 1);
    const long = Array.from({ length: 60 }, (_, index) => paragraph(`long${index}`, '"a" '.repeat(5_000)));
    const content = contentOf([...original, ...long]);
    expect(content.length).toBeGreaterThan(1_000_000);
    expect(await client.save(caller, item.id, { baseVersion: 1, content })).toMatchObject({ kind: "applied" });
    await until(() => idsOf(editor.doc).length === 61);
    editor.leave();
  });

  it("says there is no room when the document has none", async () => {
    const item = await newDocument([paragraph("intro1", "Review notes")]);
    expect(
      await client.save(caller, item.id, { baseVersion: 1, content: contentOf([paragraph("intro1", "x")]) }),
    ).toEqual({
      kind: "no_room",
    });
  });

  it("serves drive_save_version through the room while an editor is connected", async () => {
    await drive.call("ada", "PUT", "/admin/policy", {
      sharing: "editors",
      teamFolders: "admins",
      trashDays: 30,
      offlineCopyDays: 30,
      aiReadsDrive: true,
      appWrites: "allow",
    });
    const original = [paragraph("intro1", "Review notes")];
    const item = await newDocument(original);
    const identity = await seedRoom(item, original);
    const editor = await join(item.id, identity);
    await until(() => idsOf(editor.doc).length === 1);
    patchDocumentRoom(editor.doc, [...original, paragraph("typed1", "Typed first")]);
    const token = await appToken("grace");
    const response = await drive.raw("/drive/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "drive_save_version",
          arguments: {
            itemId: item.id,
            baseVersion: 1,
            content: contentOf([...original, paragraph("agent1", "Row added by the AI")]),
          },
        },
      }),
    });
    const answer = (await response.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(answer.result.isError).not.toBe(true);
    await until(() => idsOf(editor.doc).includes("agent1"));
    expect(idsOf(editor.doc).sort()).toEqual(["agent1", "intro1", "typed1"]);
    expect(editor.closes).toEqual([]);
    editor.leave();
  });

  it("saves a new version of an html page, which has no room, through drive_save_version", async () => {
    const bytes = new TextEncoder().encode("<h1>Policy</h1>");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("grace", sha256, bytes);
    const created = await drive.call("grace", "POST", "/items", {
      title: "Policy page",
      parentId: null,
      manifest: {
        kind: "artifact",
        artifactKind: "html",
        language: null,
        content: { sha256, size: bytes.byteLength, mediaType: "text/html", name: "policy.html" },
      },
    });
    const item = created.json as DriveItem;
    const token = await appToken("grace");
    const response = await drive.raw("/drive/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "drive_save_version",
          arguments: { itemId: item.id, baseVersion: 1, content: "<h1>Policy, second draft</h1>" },
        },
      }),
    });
    const answer = (await response.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(answer.result.isError).not.toBe(true);
    const saved = (await drive.call("grace", "GET", `/items/${item.id}`)).json as DriveItem;
    expect(saved.currentVersion).toBe(2);
  });

  it("only answers the Drive's service credential", async () => {
    const item = await newDocument([paragraph("intro1", "Review notes")]);
    const body = JSON.stringify({ caller, baseVersion: 1, content: "{}" });
    const unsigned = await fetch(`${origin}${roomAgentPath(item.id)}`, { method: "POST", body });
    expect(unsigned.status).toBe(401);
    const wrongKey = new RoomAgentClient({ url: origin, key: randomBytes(32) });
    expect(await wrongKey.save(caller, item.id, { baseVersion: 1, content: "{}" })).toEqual({ kind: "unreachable" });
  });
});
