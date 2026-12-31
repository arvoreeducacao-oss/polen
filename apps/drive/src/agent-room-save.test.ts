import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  Design,
  driveAppInternalAuthorizePath,
  type DesignFrame,
  type DocumentBlock,
  type DriveItem,
  type DriveVersion,
} from "@polen/shared";
import { liveRoomSnapshot, readLiveRoom, writeLiveRoom, writeLiveRoomChange } from "@polen/shared/live-room";
import { documentBlocksOfRoom, patchDocumentRoom, writeDocumentBlocksToRoom } from "@polen/shared/document-room";
import { mergeAgentBlocks } from "./agent-room-save.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace";

let drive: TestDrive;
let rpcId = 0;

const redirectUri = "http://localhost:33418/callback";
const person = (who: Who) => ({ sub: `sub-${who}`, email: `${who}@northwind.example.com`, name: who });

const paragraph = (id: string, words: string): DocumentBlock =>
  ({
    id,
    type: "paragraph",
    props: {},
    content: [{ type: "text", text: words, styles: {} }],
    children: [],
  }) as DocumentBlock;

async function signIn(who: Who) {
  const registered = await drive.raw("/drive/apps/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [redirectUri], client_name: "Claude Code" }),
  });
  const clientId = String(((await registered.json()) as Record<string, unknown>).client_id);
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorized = await drive.fromGateway(driveAppInternalAuthorizePath, {
    person: person(who),
    params: {
      clientId,
      redirectUri,
      responseType: "code",
      codeChallenge: challenge,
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

async function tool(accessToken: string, name: string, args: Record<string, unknown> = {}) {
  rpcId += 1;
  const response = await drive.raw("/drive/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method: "tools/call", params: { name, arguments: args } }),
  });
  const json = (await response.json()) as { result?: { content: { text: string }[]; isError?: boolean } };
  const text = json.result?.content[0]?.text ?? "";
  return {
    isError: json.result?.isError === true,
    text,
    value: json.result?.isError ? null : (JSON.parse(text) as Record<string, unknown>),
  };
}

async function setAppWrites(value: "allow" | "ask") {
  await drive.call("ada", "PUT", "/admin/policy", {
    sharing: "editors",
    teamFolders: "admins",
    trashDays: 30,
    offlineCopyDays: 30,
    aiReadsDrive: true,
    appWrites: value,
  });
}

async function newDocument(blocks: DocumentBlock[]): Promise<DriveItem> {
  const bytes = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, blocks }));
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

async function openRoom(item: DriveItem, blocks: DocumentBlock[], edit?: (doc: Y.Doc) => void) {
  const doc = new Y.Doc();
  writeDocumentBlocksToRoom(doc, blocks);
  edit?.(doc);
  await drive.database.query(
    "INSERT INTO document_rooms (item_id, identity, state, base_version) VALUES ($1, $2, $3, $4)",
    [item.id, randomBytes(12).toString("base64url"), Y.encodeStateAsUpdate(doc), item.currentVersion],
  );
}

async function savedBlocks(itemId: string, number: number): Promise<DocumentBlock[]> {
  const version = (await drive.call("ada", "GET", `/items/${itemId}/versions/${number}`))
    .json as unknown as DriveVersion;
  if (version.manifest.kind !== "artifact") throw new Error("not an artifact");
  const file = await drive.download("ada", itemId, version.manifest.content.sha256);
  return (JSON.parse(new TextDecoder().decode(file.bytes)) as { blocks: DocumentBlock[] }).blocks;
}

const contentOf = (blocks: DocumentBlock[]) => JSON.stringify({ schemaVersion: 1, blocks });

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace"]);
  for (const who of ["ada", "grace"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
});

afterAll(async () => {
  await drive.close();
});

describe("mergeAgentBlocks", () => {
  const base = [paragraph("a", "one"), paragraph("b", "two")];

  it("keeps what people changed in blocks the agent left alone", () => {
    const inRoom = [paragraph("a", "one"), paragraph("b", "two edited"), paragraph("p", "by people")];
    const wanted = [paragraph("a", "one agent"), paragraph("b", "two"), paragraph("n", "new")];
    expect(mergeAgentBlocks(inRoom, base, wanted)).toEqual([
      paragraph("a", "one agent"),
      paragraph("b", "two edited"),
      paragraph("n", "new"),
      paragraph("p", "by people"),
    ]);
  });

  it("gives up when people and the agent changed the same block", () => {
    const inRoom = [paragraph("a", "one edited"), paragraph("b", "two")];
    expect(mergeAgentBlocks(inRoom, base, [paragraph("a", "one agent"), paragraph("b", "two")])).toBeNull();
    expect(mergeAgentBlocks(inRoom, base, [paragraph("b", "two")])).toBeNull();
  });

  it("gives up when a person removed a block the agent changed, and accepts a removal both sides made", () => {
    const removedByPerson = [paragraph("b", "two")];
    expect(mergeAgentBlocks(removedByPerson, base, [paragraph("a", "one agent"), paragraph("b", "two")])).toBeNull();
    expect(mergeAgentBlocks(removedByPerson, base, [paragraph("b", "two")])).toEqual([paragraph("b", "two")]);
  });

  it("refuses to reorder blocks it cannot move in the room", () => {
    expect(() => mergeAgentBlocks(base, base, [paragraph("b", "two"), paragraph("a", "one")])).toThrow();
  });
});

describe("an AI tool saving into a document someone has open", () => {
  it("lands as the next version and keeps what people already wrote in the room", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const original = [paragraph("intro1", "Review notes")];
    const item = await newDocument(original);
    await openRoom(item, original, (doc) =>
      patchDocumentRoom(doc, [...original, paragraph("people1", "Written by a person")]),
    );
    const saved = await tool(grace, "drive_save_version", {
      itemId: item.id,
      baseVersion: 1,
      content: contentOf([...original, paragraph("agent1", "Row added by the AI")]),
    });
    expect(saved.value).toMatchObject({ version: 2 });
    expect((await savedBlocks(item.id, 2)).map((block) => block.id)).toEqual(["intro1", "agent1", "people1"]);
    const room = await drive.database.query("SELECT base_version, state FROM document_rooms WHERE item_id = $1", [
      item.id,
    ]);
    expect(room.rows[0]).toMatchObject({ base_version: 2 });
    const roomDoc = new Y.Doc();
    Y.applyUpdate(roomDoc, room.rows[0]?.state as Uint8Array);
    expect(documentBlocksOfRoom(roomDoc).map((block) => block.id)).toEqual(["intro1", "agent1", "people1"]);
    const versions = (await drive.call("ada", "GET", `/items/${item.id}/versions`)).json.versions as {
      madeBy: unknown;
    }[];
    expect(versions[0]?.madeBy).toMatchObject({ type: "ai" });
  });

  it("refuses without losing anything when a person changed the same block", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const original = [paragraph("intro1", "Review notes")];
    const item = await newDocument(original);
    await openRoom(item, original, (doc) => patchDocumentRoom(doc, [paragraph("intro1", "Review notes, edited")]));
    const refused = await tool(grace, "drive_save_version", {
      itemId: item.id,
      baseVersion: 1,
      content: contentOf([paragraph("intro1", "Review notes by the AI")]),
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("newer version");
    expect((await drive.call("ada", "GET", `/items/${item.id}`)).json).toMatchObject({ currentVersion: 1 });
  });

  it("does not ask for approval when the save cannot happen", async () => {
    await setAppWrites("ask");
    const grace = await signIn("grace");
    const original = [paragraph("intro1", "Review notes")];
    const item = await newDocument(original);
    await openRoom(item, original, (doc) => patchDocumentRoom(doc, [paragraph("intro1", "Review notes, edited")]));
    const conflicting = await tool(grace, "drive_save_version", {
      itemId: item.id,
      baseVersion: 1,
      content: contentOf([paragraph("intro1", "Review notes by the AI")]),
    });
    expect(conflicting.isError).toBe(true);
    expect(conflicting.text).not.toContain("approvalId");
    const stale = await tool(grace, "drive_save_version", { itemId: item.id, baseVersion: 7, content: "{}" });
    expect(stale.isError).toBe(true);
    expect(stale.text).not.toContain("approvalId");
    const fresh = await tool(grace, "drive_save_version", {
      itemId: item.id,
      baseVersion: 1,
      content: contentOf([...original, paragraph("agent1", "Row added by the AI")]),
    });
    expect(fresh.text).toContain("approvalId");
    await setAppWrites("allow");
  });
});

const screen = (id: string, number: number, html: string): DesignFrame => ({
  id,
  name: `Screen ${number}`,
  device: "desktop",
  x: number * 1520,
  y: 0,
  width: 1440,
  height: 900,
  html,
  number,
  section: null,
});

const classes = Design.parse({
  schemaVersion: 2,
  css: "",
  start: "f_classlist",
  sections: [],
  frames: [screen("f_classlist", 1, "<h1>Classes</h1>"), screen("f_classone", 2, "<h1>Class 5A</h1>")],
});

async function newDesign(): Promise<DriveItem> {
  const bytes = new TextEncoder().encode(JSON.stringify(classes));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await drive.upload("ada", sha256, bytes);
  const item = (
    await drive.call("ada", "POST", "/items", {
      title: "Classes design",
      parentId: null,
      manifest: {
        kind: "artifact",
        artifactKind: "design",
        language: null,
        content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "classes.polen-design.json" },
      },
    })
  ).json as DriveItem;
  await drive.call("ada", "PUT", `/items/${item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "editor",
  });
  const doc = new Y.Doc();
  writeLiveRoom(doc, "design", classes);
  const snapshot = liveRoomSnapshot(doc);
  if (!snapshot) throw new Error("no room");
  writeLiveRoomChange(doc, snapshot, {
    ...classes,
    frames: [screen("f_classlist", 1, "<h1>All classes</h1>"), classes.frames[1]],
  });
  await drive.database.query(
    "INSERT INTO document_rooms (item_id, identity, state, base_version) VALUES ($1, $2, $3, $4)",
    [item.id, randomBytes(12).toString("base64url"), Y.encodeStateAsUpdate(doc), item.currentVersion],
  );
  return item;
}

async function roomDesign(itemId: string): Promise<Design> {
  const room = await drive.database.query("SELECT state FROM document_rooms WHERE item_id = $1", [itemId]);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, room.rows[0]?.state as Uint8Array);
  return Design.parse(readLiveRoom(doc)?.content);
}

describe("an AI tool saving into a design someone has open", () => {
  it("keeps the frame a person changed and lands the frame the AI changed", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const item = await newDesign();
    const saved = await tool(grace, "drive_save_version", {
      itemId: item.id,
      baseVersion: 1,
      content: JSON.stringify({
        ...classes,
        frames: [classes.frames[0], screen("f_classone", 2, "<h1>Class 5B</h1>")],
      }),
    });
    expect(saved.value).toMatchObject({ version: 2 });
    expect((await roomDesign(item.id)).frames.map((frame) => frame.html)).toEqual([
      "<h1>All classes</h1>",
      "<h1>Class 5B</h1>",
    ]);
  });

  it("refuses without losing anything when the person changed the same frame", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const item = await newDesign();
    const refused = await tool(grace, "drive_save_version", {
      itemId: item.id,
      baseVersion: 1,
      content: JSON.stringify({
        ...classes,
        frames: [screen("f_classlist", 1, "<h1>Every class</h1>"), classes.frames[1]],
      }),
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("newer version");
    expect((await roomDesign(item.id)).frames.map((frame) => frame.html)).toEqual([
      "<h1>All classes</h1>",
      "<h1>Class 5A</h1>",
    ]);
  });
});
