import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  documentInlineText,
  driveAppInternalAuthorizePath,
  isDocumentTable,
  type DocumentBlock,
  type DocumentTable,
  type DriveItem,
  type DriveVersion,
} from "@polen/shared";
import { markdownToBlocks } from "@polen/shared/document-edit";
import {
  documentBlocksOfRoom,
  patchDocumentRoom,
  setDocumentRoomWidth,
  writeDocumentBlocksToRoom,
} from "@polen/shared/document-room";
import { applySpreadsheetOps, emptyWorkbook, type Workbook } from "@polen/shared/spreadsheet";
import { deckFromModelInput, type Deck } from "@polen/shared";
import { boardFromModelInput, type BoardScene } from "@polen/shared/board";
import { liveRoomSnapshot, writeLiveRoom, writeLiveRoomChange } from "@polen/shared/live-room";
import type { DriveComment, ServiceNotification } from "@polen/shared";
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

function trackerTable(): DocumentBlock {
  const [table] = markdownToBlocks("| Item | Owner |\n| --- | --- |\n| Login page | Ada |\n| Reports | Grace |");
  if (!table) throw new Error("no table");
  return { ...table, id: "tracker1" };
}

function tableOf(blocks: DocumentBlock[]): DocumentTable {
  const block = blocks.find((candidate) => candidate.id === "tracker1");
  if (!block || !isDocumentTable(block.content)) throw new Error("no table");
  return block.content;
}

function cellText(table: DocumentTable, row: number, column: number): string {
  const cell = table.rows[row]?.cells[column];
  if (!cell) return "";
  return documentInlineText(Array.isArray(cell) ? cell : cell.content);
}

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
  const json = (await response.json()) as {
    result?: { content: { type: string; text?: string }[]; isError?: boolean };
  };
  const text = json.result?.content[0]?.text ?? "";
  return {
    isError: json.result?.isError === true,
    text,
    value: json.result?.isError ? null : (JSON.parse(text) as Record<string, unknown>),
  };
}

async function newArtifact(artifactKind: string, content: object, name: string): Promise<DriveItem> {
  const bytes = new TextEncoder().encode(JSON.stringify(content));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await drive.upload("ada", sha256, bytes);
  const created = await drive.call("ada", "POST", "/items", {
    title: "Review tracker",
    parentId: null,
    manifest: {
      kind: "artifact",
      artifactKind,
      language: null,
      content: { sha256, size: bytes.byteLength, mediaType: "application/json", name },
    },
  });
  const item = created.json as DriveItem;
  await drive.call("ada", "PUT", `/items/${item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "editor",
  });
  return item;
}

const newDocument = (blocks: DocumentBlock[]) =>
  newArtifact("document", { schemaVersion: 1, blocks }, "tracker.moss-doc.json");

async function openRoom(item: DriveItem, blocks: DocumentBlock[], edit: (doc: Y.Doc) => void) {
  const doc = new Y.Doc();
  writeDocumentBlocksToRoom(doc, blocks);
  edit(doc);
  await drive.database.query(
    "INSERT INTO document_rooms (item_id, identity, state, base_version) VALUES ($1, $2, $3, $4)",
    [item.id, randomBytes(12).toString("base64url"), Y.encodeStateAsUpdate(doc), item.currentVersion],
  );
}

async function savedContent<Content>(itemId: string, number: number): Promise<Content> {
  const version = (await drive.call("ada", "GET", `/items/${itemId}/versions/${number}`))
    .json as unknown as DriveVersion;
  if (version.manifest.kind !== "artifact") throw new Error("not an artifact");
  const file = await drive.download("ada", itemId, version.manifest.content.sha256);
  return JSON.parse(new TextDecoder().decode(file.bytes)) as Content;
}

const notices: ServiceNotification[] = [];

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace"], { notifier: { send: (notice) => notices.push(notice) } });
  for (const who of ["ada", "grace"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  await drive.call("ada", "PUT", "/admin/policy", {
    sharing: "editors",
    teamFolders: "admins",
    trashDays: 30,
    offlineCopyDays: 30,
    aiReadsDrive: true,
    appWrites: "allow",
  });
});

afterAll(async () => {
  await drive.close();
});

describe("editing a document from an AI tool", () => {
  it("outlines the document as people have it open, with block ids", async () => {
    const grace = await signIn("grace");
    const original = [paragraph("intro1", "Review notes"), trackerTable()];
    const item = await newDocument(original);
    await openRoom(item, original, (doc) =>
      patchDocumentRoom(doc, [...original, paragraph("people1", "Written by a person")]),
    );
    const read = await tool(grace, "drive_outline", { itemId: item.id });
    expect(read.value).toMatchObject({ kind: "document" });
    const outline = String(read.value?.outline);
    expect(outline).toContain("[intro1");
    expect(outline).toContain("Written by a person");
    expect(outline).toContain("Login page");
  });

  it("merges and splits table cells while the document is open", async () => {
    const grace = await signIn("grace");
    const original = [paragraph("intro1", "Review notes"), trackerTable()];
    const item = await newDocument(original);
    await openRoom(item, original, () => undefined);
    const merged = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "merge_cells", block: "tracker1", row: 1, column: "Owner", rows: 2 }],
    });
    expect(merged.isError).toBe(false);
    const outline = String((await tool(grace, "drive_outline", { itemId: item.id })).value?.outline);
    expect(outline).toContain("| Login page | Ada Grace {merged rows=2 columns=1} |");
    const split = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "split_cells", block: "tracker1", row: 2, column: 2 }],
    });
    expect(split.isError).toBe(false);
    const after = String((await tool(grace, "drive_outline", { itemId: item.id })).value?.outline);
    expect(after).toContain("| Login page | Ada Grace |");
    expect(after).not.toContain("{merged");
  });

  it("changes one table cell while a person edits another cell of the same table", async () => {
    const grace = await signIn("grace");
    const original = [paragraph("intro1", "Review notes"), trackerTable()];
    const item = await newDocument(original);
    await openRoom(item, original, (doc) => {
      const blocks = documentBlocksOfRoom(doc);
      const table = tableOf(blocks);
      const rows = table.rows.map((row, index) =>
        index === 1
          ? { ...row, cells: [[{ type: "text" as const, text: "Login page v2", styles: {} }], ...row.cells.slice(1)] }
          : row,
      );
      patchDocumentRoom(
        doc,
        blocks.map((block) => (block.id === "tracker1" ? { ...block, content: { ...table, rows } } : block)),
      );
    });
    const edited = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [
        { type: "set_cell", block: "tracker1", row: 2, column: "Owner", value: "Ada" },
        { type: "insert_after", block: "intro1", markdown: "Added by the AI." },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(edited.value).toMatchObject({ item: { version: 2 } });
    const saved = await savedContent<{ blocks: DocumentBlock[] }>(item.id, 2);
    const table = tableOf(saved.blocks);
    expect(cellText(table, 1, 0)).toBe("Login page v2");
    expect(cellText(table, 2, 1)).toBe("Ada");
    expect(saved.blocks.map((block) => block.type)).toEqual(["paragraph", "paragraph", "table"]);
  });

  it("adds table rows while a person edits a cell of the same table", async () => {
    const grace = await signIn("grace");
    const original = [paragraph("intro1", "Review notes"), trackerTable()];
    const item = await newDocument(original);
    await openRoom(item, original, (doc) => {
      const blocks = documentBlocksOfRoom(doc);
      const table = tableOf(blocks);
      const rows = table.rows.map((row, index) =>
        index === 2
          ? { ...row, cells: [[{ type: "text" as const, text: "Reports v2", styles: {} }], ...row.cells.slice(1)] }
          : row,
      );
      patchDocumentRoom(
        doc,
        blocks.map((block) => (block.id === "tracker1" ? { ...block, content: { ...table, rows } } : block)),
      );
    });
    const edited = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [
        {
          type: "insert_rows",
          block: "tracker1",
          rows: [
            ["Onboarding", "Ada"],
            ["Exports", "Grace"],
          ],
        },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(String(edited.value?.summary)).toContain("added 2 table rows");
    const table = tableOf((await savedContent<{ blocks: DocumentBlock[] }>(item.id, 2)).blocks);
    expect(table.rows.map((_, row) => cellText(table, row, 0))).toEqual([
      "Item",
      "Login page",
      "Reports v2",
      "Onboarding",
      "Exports",
    ]);
  });

  it("reads and edits a wide document a person has open", async () => {
    const grace = await signIn("grace");
    const original = [paragraph("intro1", "Review notes"), trackerTable()];
    const item = await newArtifact(
      "document",
      { schemaVersion: 1, blocks: original, layout: { width: "wide" } },
      "tracker.moss-doc.json",
    );
    await openRoom(item, original, (doc) => setDocumentRoomWidth(doc, "wide"));
    const read = await tool(grace, "drive_outline", { itemId: item.id });
    expect(read.isError).toBe(false);
    expect(String(read.value?.outline)).toContain("[tracker1");
    const edited = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "insert_rows", block: "tracker1", rows: [["Onboarding", "Ada"]] }],
    });
    expect(edited.isError).toBe(false);
    const saved = await savedContent<{ blocks: DocumentBlock[]; layout?: { width: string } }>(item.id, 2);
    expect(saved.layout).toEqual({ width: "wide" });
    expect(cellText(tableOf(saved.blocks), 3, 0)).toBe("Onboarding");
  });

  it("mentions a person written by name and lets them know", async () => {
    const ada = await signIn("ada");
    const original = [paragraph("intro1", "Review notes"), trackerTable()];
    const item = await newDocument(original);
    notices.length = 0;
    const edited = await tool(ada, "drive_document_edit", {
      itemId: item.id,
      operations: [
        { type: "set_column", block: "tracker1", column: "Owner", columnType: "person" },
        { type: "insert_rows", block: "tracker1", rows: [["Onboarding", "@[grace@northwind.example.com]"]] },
        { type: "insert_after", block: "intro1", markdown: "Ask @[Grace] and @[Nobody Here]." },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(String(edited.value?.summary)).toContain('Nobody in the company matches "Nobody Here"');
    const saved = await savedContent<{ blocks: DocumentBlock[] }>(item.id, 2);
    const graceId = await drive.personId("grace");
    const owner = tableOf(saved.blocks).rows[3]?.cells[1];
    const ownerContent = owner && !Array.isArray(owner) ? owner.content : owner;
    expect(ownerContent).toEqual([
      expect.objectContaining({
        type: "mention",
        props: expect.objectContaining({ personId: graceId, variant: "person" }),
      }),
    ]);
    const asked = saved.blocks[1]?.content;
    expect(asked).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "mention", props: expect.objectContaining({ personId: graceId }) }),
        expect.objectContaining({ type: "text", text: expect.stringContaining("@[Nobody Here]") }),
      ]),
    );
    expect(notices).toEqual([
      expect.objectContaining({ kind: "drive_mention", recipients: ["grace@northwind.example.com"] }),
    ]);
  });

  it("mentions a person written by name in a document a person has open", async () => {
    const ada = await signIn("ada");
    const original = [paragraph("intro1", "Review notes"), trackerTable()];
    const item = await newDocument(original);
    await openRoom(item, original, (doc) =>
      patchDocumentRoom(doc, [...original, paragraph("people1", "Written by a person")]),
    );
    notices.length = 0;
    const edited = await tool(ada, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "insert_after", block: "intro1", markdown: "Owner: @[grace]" }],
    });
    expect(edited.isError).toBe(false);
    const saved = await savedContent<{ blocks: DocumentBlock[] }>(item.id, 2);
    expect(saved.blocks[1]?.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "mention",
          props: expect.objectContaining({ personId: await drive.personId("grace") }),
        }),
      ]),
    );
    expect(saved.blocks.at(-1)?.id).toBe("people1");
    expect(notices).toEqual([
      expect.objectContaining({ kind: "drive_mention", recipients: ["grace@northwind.example.com"] }),
    ]);
  });

  it("changes block kinds, nesting, styles and table columns in a document a person has open", async () => {
    const grace = await signIn("grace");
    const original = [paragraph("intro1", "Review notes"), paragraph("inner1", "Details"), trackerTable()];
    const item = await newDocument(original);
    await openRoom(item, original, () => undefined);
    const edited = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [
        { type: "set_block", block: "intro1", blockType: "toggleListItem", textColor: "red" },
        { type: "move", block: "inner1", into: "intro1" },
        { type: "replace", block: "inner1", markdown: 'Details <u>underlined</u> <span data-color="blue">blue</span>' },
        { type: "insert_column", block: "tracker1", after: 0, name: "Done", columnType: "checkbox" },
        { type: "move_rows", block: "tracker1", rows: [2], after: 0 },
      ],
    });
    expect(edited.isError).toBe(false);
    const saved = await savedContent<{ blocks: DocumentBlock[] }>(item.id, 2);
    const [toggle] = saved.blocks;
    expect(toggle).toMatchObject({
      id: "intro1",
      type: "toggleListItem",
      props: expect.objectContaining({ textColor: "red" }),
    });
    expect(toggle?.children?.[0]?.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: "underlined", styles: expect.objectContaining({ underline: true }) }),
        expect.objectContaining({ text: "blue", styles: expect.objectContaining({ textColor: "blue" }) }),
      ]),
    );
    const table = tableOf(saved.blocks);
    expect(table.rows.map((_, row) => cellText(table, row, 1))).toEqual(["Item", "Reports", "Login page"]);
    expect(cellText(table, 0, 0)).toBe("Done");
    expect(table.columns?.[0]?.type).toBe("checkbox");
    const outline = await tool(grace, "drive_outline", { itemId: item.id });
    expect(String(outline.value?.outline)).toContain("{toggle color=red}");
  });

  it("leaves names it did not write alone when it edits another cell", async () => {
    const ada = await signIn("ada");
    const tracker = trackerTable();
    const table = tableOf([tracker]);
    const owners: DocumentTable = {
      ...table,
      columns: [
        { type: "text", header: "Item" },
        { type: "person", header: "Owner" },
      ],
      rows: table.rows.map((row, index) =>
        index === 0 ? row : { ...row, cells: [row.cells[0] ?? [], [{ type: "text", text: "@[grace]", styles: {} }]] },
      ),
    };
    const item = await newDocument([paragraph("intro1", "Review notes"), { ...tracker, content: owners }]);
    notices.length = 0;
    const edited = await tool(ada, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "set_cell", block: "tracker1", row: 1, column: "Item", value: "Login page v2" }],
    });
    expect(edited.isError).toBe(false);
    expect(String(edited.value?.summary)).not.toContain("Nobody in the company");
    const saved = tableOf((await savedContent<{ blocks: DocumentBlock[] }>(item.id, 2)).blocks);
    const owner = saved.rows[1]?.cells[1];
    const ownerContent = owner && !Array.isArray(owner) ? owner.content : owner;
    expect(ownerContent?.some((inline) => inline.type === "mention")).toBe(false);
    expect(notices).toEqual([]);
  });

  it("stores an image and places it in a document, with or without a room", async () => {
    const grace = await signIn("grace");
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ).toString("base64");
    for (const withRoom of [false, true]) {
      const original = [paragraph("intro1", "Review notes")];
      const item = await newDocument(original);
      if (withRoom) await openRoom(item, original, () => undefined);
      const added = await tool(grace, "drive_add_image", {
        itemId: item.id,
        name: "dot.png",
        mediaType: "image/png",
        data: png,
      });
      expect(added.isError).toBe(false);
      const fileId = String(added.value?.fileId);
      expect(fileId).toMatch(/^file_[0-9a-z]{16}$/);
      expect(String(added.value?.place)).toContain(`moss-file:${fileId}`);
      const edited = await tool(grace, "drive_document_edit", {
        itemId: item.id,
        operations: [{ type: "insert_after", block: "intro1", markdown: `![A dot](polen-file:${fileId})` }],
      });
      expect(edited.isError).toBe(false);
      const current = (await drive.call("ada", "GET", `/items/${item.id}`)).json as unknown as DriveItem;
      const version = (await drive.call("ada", "GET", `/items/${item.id}/versions/${current.currentVersion}`))
        .json as unknown as DriveVersion;
      if (version.manifest.kind !== "artifact") throw new Error("not an artifact");
      expect(version.manifest.files?.map((file) => file.id)).toContain(fileId);
      const saved = await savedContent<{ blocks: DocumentBlock[] }>(item.id, current.currentVersion);
      expect(saved.blocks[1]).toMatchObject({
        type: "image",
        props: expect.objectContaining({ url: `moss-file:${fileId}` }),
      });
    }
  });

  it("stores an image and places it on a board, with or without a room", async () => {
    const grace = await signIn("grace");
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ).toString("base64");
    for (const withRoom of [false, true]) {
      const built = boardFromModelInput({ elements: [{ id: "note", type: "sticky", text: "Mood", x: 0, y: 0 }] });
      if (!built.ok) throw new Error(built.error);
      const item = await newArtifact("board", built.scene, "mood.moss-board.json");
      if (withRoom) {
        const doc = new Y.Doc();
        writeLiveRoom(doc, "board", built.scene);
        await drive.database.query(
          "INSERT INTO document_rooms (item_id, identity, state, base_version) VALUES ($1, $2, $3, $4)",
          [item.id, randomBytes(12).toString("base64url"), Y.encodeStateAsUpdate(doc), item.currentVersion],
        );
      }
      const added = await tool(grace, "drive_add_image", {
        itemId: item.id,
        name: "dot.png",
        mediaType: "image/png",
        data: png,
      });
      expect(added.isError).toBe(false);
      const fileId = String(added.value?.fileId);
      expect(String(added.value?.place)).toContain(fileId);
      const edited = await tool(grace, "drive_board_edit", {
        itemId: item.id,
        operations: [
          { op: "add", elements: [{ id: "photo", type: "image", fileId, x: 300, y: 0, width: 240, height: 160 }] },
        ],
      });
      expect(edited.isError).toBe(false);
      const current = (await drive.call("ada", "GET", `/items/${item.id}`)).json as unknown as DriveItem;
      const saved = await savedContent<BoardScene>(item.id, current.currentVersion);
      expect(saved.elements.find((element) => element.id === "photo")).toMatchObject({
        type: "image",
        fileId,
        width: 240,
        height: 160,
      });
      expect(saved.files[fileId]).toMatchObject({ id: fileId, fileId, mimeType: "image/png" });
      const read = await tool(grace, "drive_outline", { itemId: item.id });
      expect(String(read.value?.outline)).toContain(`file ${fileId}`);
    }
  });

  it("refuses a board image the item does not hold", async () => {
    const grace = await signIn("grace");
    const built = boardFromModelInput({ elements: [{ id: "note", type: "sticky", text: "Mood", x: 0, y: 0 }] });
    if (!built.ok) throw new Error(built.error);
    const item = await newArtifact("board", built.scene, "mood.moss-board.json");
    const refused = await tool(grace, "drive_board_edit", {
      itemId: item.id,
      operations: [
        {
          op: "add",
          elements: [{ type: "image", fileId: "file_0123456789abcdef", x: 0, y: 0, width: 10, height: 10 }],
        },
      ],
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("has no image file_0123456789abcdef");
  });

  it("refuses an image file the item does not hold", async () => {
    const grace = await signIn("grace");
    const item = await newDocument([paragraph("intro1", "Review notes")]);
    const refused = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "append", markdown: "![Elsewhere](moss-file:file_0123456789abcdef)" }],
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("has no image file_0123456789abcdef");
  });

  it("refuses data that is not the image it says", async () => {
    const grace = await signIn("grace");
    const item = await newDocument([paragraph("intro1", "Review notes")]);
    const refused = await tool(grace, "drive_add_image", {
      itemId: item.id,
      name: "dot.png",
      mediaType: "image/png",
      data: Buffer.from("not an image at all").toString("base64"),
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("not a image/png image");
  });

  it("saves a new version when nobody has the document open", async () => {
    const grace = await signIn("grace");
    const item = await newDocument([paragraph("intro1", "Review notes")]);
    const edited = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "replace", block: "intro1", markdown: "Review notes, final" }],
    });
    expect(edited.value).toMatchObject({ item: { version: 2 } });
    const saved = await savedContent<{ blocks: DocumentBlock[] }>(item.id, 2);
    expect(saved.blocks.map((block) => block.id)).toEqual(["intro1"]);
    expect(JSON.stringify(saved.blocks[0]?.content)).toContain("Review notes, final");
  });

  it("explains a bad operation and leaves the document as it was", async () => {
    const grace = await signIn("grace");
    const item = await newDocument([paragraph("intro1", "Review notes")]);
    const refused = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "delete", block: "missing1" }],
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("no block missing1");
    expect((await drive.call("ada", "GET", `/items/${item.id}`)).json).toMatchObject({ currentVersion: 1 });
  });

  it("refuses an image made in a chat", async () => {
    const grace = await signIn("grace");
    const item = await newDocument([paragraph("intro1", "Review notes")]);
    const refused = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "append", markdown: "![Chart](art_abcdefgh12345678)" }],
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("Images made in a chat");
  });
});

describe("editing other files from an AI tool", () => {
  it("writes cells into a spreadsheet", async () => {
    const grace = await signIn("grace");
    const item = await newArtifact("spreadsheet", emptyWorkbook("Budget"), "budget.moss-sheet.json");
    const edited = await tool(grace, "drive_spreadsheet_edit", {
      itemId: item.id,
      operations: [
        {
          op: "set_range",
          range: "A1:B2",
          values: [
            ["Item", "Cost"],
            ["Books", 120],
          ],
        },
      ],
    });
    expect(edited.isError).toBe(false);
    const saved = await savedContent<Workbook>(item.id, 2);
    expect(saved.sheets[0]?.cells.B2).toMatchObject({ value: 120 });
    const read = await tool(grace, "drive_outline", { itemId: item.id });
    expect(String(read.value?.outline)).toContain("Books");
  });

  it("inserts rows into a spreadsheet and says where the rows went", async () => {
    const grace = await signIn("grace");
    const budget = applySpreadsheetOps(emptyWorkbook("Budget"), [
      {
        op: "set_range",
        range: "A1",
        values: [
          ["Item", "Cost"],
          ["Books", 120],
          ["Paper", 30],
          ["Total", "=SUM(B2:B3)"],
        ],
      },
    ]);
    if (!budget.ok) throw new Error(budget.message);
    const item = await newArtifact("spreadsheet", budget.workbook, "budget.moss-sheet.json");
    const sheet = budget.workbook.sheets[0];
    if (!sheet) throw new Error("no sheet");
    const cells = { sheet: sheet.id, sheetName: sheet.name, range: "B3", header: "Cost", quote: "30" };
    expect((await drive.call("ada", "POST", `/items/${item.id}/comments`, { body: "Paper?", cells })).status).toBe(201);
    const edited = await tool(grace, "drive_spreadsheet_edit", {
      itemId: item.id,
      operations: [
        { op: "insert_rows", before: 3 },
        { op: "set_range", range: "A3:B3", values: [["Ink", 45]] },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(String(edited.value?.summary)).toContain("Inserted 1 row above row 3; what was in row 3 is now in row 4.");
    const saved = await savedContent<Workbook>(item.id, 2);
    expect(saved.sheets[0]?.cells.A4).toEqual({ value: "Paper" });
    expect(saved.sheets[0]?.cells.B5).toEqual({ formula: "=SUM(B2:B4)" });
    const listed = (await drive.call("ada", "GET", `/items/${item.id}/comments`)).json as { comments: DriveComment[] };
    expect(listed.comments.map((comment) => comment.cells)).toEqual([{ ...cells, range: "B4" }]);
  });

  it("writes cells into a spreadsheet a person has open and keeps the cell they changed", async () => {
    const grace = await signIn("grace");
    const budget = applySpreadsheetOps(emptyWorkbook("Budget"), [
      {
        op: "set_range",
        range: "A1:B2",
        values: [
          ["Item", "Cost"],
          ["Books", 120],
        ],
      },
    ]);
    if (!budget.ok) throw new Error(budget.message);
    const item = await newArtifact("spreadsheet", budget.workbook, "budget.moss-sheet.json");
    const doc = new Y.Doc();
    writeLiveRoom(doc, "spreadsheet", budget.workbook);
    const snapshot = liveRoomSnapshot(doc);
    const typed = applySpreadsheetOps(budget.workbook, [{ op: "set_range", range: "B2", values: [[150]] }]);
    if (!snapshot || !typed.ok) throw new Error("no room");
    writeLiveRoomChange(doc, snapshot, typed.workbook);
    await drive.database.query(
      "INSERT INTO document_rooms (item_id, identity, state, base_version) VALUES ($1, $2, $3, $4)",
      [item.id, randomBytes(12).toString("base64url"), Y.encodeStateAsUpdate(doc), item.currentVersion],
    );
    const edited = await tool(grace, "drive_spreadsheet_edit", {
      itemId: item.id,
      operations: [{ op: "set_range", range: "A3:B3", values: [["Paper", 30]] }],
    });
    expect(edited.isError).toBe(false);
    const saved = await savedContent<Workbook>(item.id, 2);
    expect(saved.sheets[0]?.cells.B2).toMatchObject({ value: 150 });
    expect(saved.sheets[0]?.cells.A3).toMatchObject({ value: "Paper" });
  });

  it("copies, lines up and fills in a presentation the way the editor does", async () => {
    const grace = await signIn("grace");
    const deck = deckFromModelInput({
      slides: [
        { layout: "title", title: "Q3 review" },
        { layout: "table", title: "Owners", table: { header: ["Play", "Owner"], rows: [["Expand", "Marta Silva"]] } },
      ],
    });
    const item = await newArtifact("presentation", deck, "review.moss-deck.json");
    const edited = await tool(grace, "drive_presentation_edit", {
      itemId: item.id,
      operations: [
        { op: "add_element", index: 1, element: { kind: "shape", frame: { x: 100, y: 500, w: 200, h: 80 } } },
        { op: "update_slide", index: 1, slide: { background: "accentSoft" } },
        { op: "duplicate_slide", index: 1 },
        { op: "insert_row", index: 3, cells: ["Win back", "Diego Rocha"] },
        { op: "align", index: 1, targets: ["cover"], edge: "top" },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(String(edited.value?.summary)).toMatch(
      /^5 changes applied\. New elements on slide 1: e_\w+; slide 2: e_\w+\.$/,
    );
    const saved = await savedContent<Deck>(item.id, 2);
    expect(saved.slides.map((slide) => [slide.layout, slide.background ?? null, slide.elements.length])).toEqual([
      ["title", "accentSoft", 1],
      ["title", "accentSoft", 1],
      ["table", null, 0],
    ]);
    expect(saved.slides[0]?.placements.cover?.frame).toEqual({ x: 96, y: 0, w: 1088, h: 528 });
    expect(saved.slides[2]?.table?.rows).toEqual([
      ["Expand", "Marta Silva"],
      ["Win back", "Diego Rocha"],
    ]);
    const read = await tool(grace, "drive_outline", { itemId: item.id });
    expect(String(read.value?.outline)).toContain("background: accentSoft");
  });

  it("restyles and reorders a board a person has open and keeps what they moved", async () => {
    const grace = await signIn("grace");
    const built = boardFromModelInput({
      elements: [
        { id: "first", type: "sticky", text: "First idea", x: 0, y: 0 },
        { id: "second", type: "sticky", text: "Second idea", x: 300, y: 0 },
      ],
    });
    if (!built.ok) throw new Error(built.error);
    const item = await newArtifact("board", built.scene, "ideas.moss-board.json");
    const doc = new Y.Doc();
    writeLiveRoom(doc, "board", built.scene);
    const snapshot = liveRoomSnapshot(doc);
    if (!snapshot) throw new Error("no room");
    writeLiveRoomChange(doc, snapshot, {
      ...built.scene,
      elements: built.scene.elements.map((element) =>
        element.id === "second" ? { ...element, x: 320, version: element.version + 1 } : element,
      ),
    });
    await drive.database.query(
      "INSERT INTO document_rooms (item_id, identity, state, base_version) VALUES ($1, $2, $3, $4)",
      [item.id, randomBytes(12).toString("base64url"), Y.encodeStateAsUpdate(doc), item.currentVersion],
    );
    const edited = await tool(grace, "drive_board_edit", {
      itemId: item.id,
      operations: [
        { op: "order", ids: ["first"], to: "front" },
        { op: "update", id: "first", stroke: "#c2255c", strokeWidth: "extra-bold" },
        { op: "duplicate", ids: ["second"], dx: 0, dy: 300 },
        { op: "canvas", background: "#f8f9fa" },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(String(edited.value?.summary)).toContain("Copied second to second_copy. The canvas changed.");
    const saved = await savedContent<BoardScene>(item.id, 2);
    const shapes = saved.elements.filter((element) => !(element.type === "text" && element.containerId));
    expect(shapes.map((element) => element.id)).toEqual(["second", "second_copy", "first"]);
    expect(shapes.find((element) => element.id === "second")?.x).toBe(320);
    expect(shapes.find((element) => element.id === "first")).toMatchObject({ strokeColor: "#c2255c", strokeWidth: 4 });
    expect(saved.appState.viewBackgroundColor).toBe("#f8f9fa");
    const read = await tool(grace, "drive_outline", { itemId: item.id });
    expect(String(read.value?.outline)).toContain("The canvas is #f8f9fa.");
  });

  it("names the right tool when the kind does not match", async () => {
    const grace = await signIn("grace");
    const item = await newArtifact("spreadsheet", emptyWorkbook("Budget"), "budget.moss-sheet.json");
    const refused = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "append", markdown: "Hello" }],
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("drive_spreadsheet_edit");
  });
});

describe("the Drive tools around a document", () => {
  async function typedTracker() {
    const grace = await signIn("grace");
    const original = [paragraph("intro1", "Review notes"), trackerTable()];
    const item = await newDocument(original);
    const typed = await tool(grace, "drive_document_edit", {
      itemId: item.id,
      operations: [{ type: "set_column", block: "tracker1", column: "Owner", columnType: "person" }],
    });
    expect(typed.isError).toBe(false);
    return { grace, item };
  }

  it("asks for an operation and leaves the page width out of the outline", async () => {
    const grace = await signIn("grace");
    const item = await newDocument([paragraph("intro1", "Review notes")]);
    const nothing = await tool(grace, "drive_document_edit", { itemId: item.id, operations: [] });
    expect(nothing.isError).toBe(true);
    const read = await tool(grace, "drive_outline", { itemId: item.id });
    expect(read.value).not.toHaveProperty("width");
  });

  it("renames an item", async () => {
    const item = await newDocument([paragraph("intro1", "Review notes")]);
    const ada = await signIn("ada");
    const renamed = await tool(ada, "drive_rename", { itemId: item.id, title: "Launch tracker" });
    expect(renamed.value).toMatchObject({ title: "Launch tracker" });
  });

  it("comments on a table row with a mention, then edits, resolves and deletes it", async () => {
    const { grace, item } = await typedTracker();
    notices.length = 0;
    const commented = await tool(grace, "drive_comment", {
      itemId: item.id,
      body: "@[ada] can you check this one? cc @[Nobody Here]",
      row: { block: "tracker1", row: 2 },
    });
    expect(commented.isError).toBe(false);
    expect(commented.value).toMatchObject({ notMentioned: ["Nobody Here"] });
    const commentId = String(commented.value?.id);
    expect(notices).toEqual([expect.objectContaining({ kind: "drive_comment" })]);

    const listed = await tool(grace, "drive_comments", { itemId: item.id });
    const [first] = (listed.value?.comments ?? []) as Record<string, unknown>[];
    expect(first).toMatchObject({
      id: commentId,
      body: "@ada can you check this one? cc @Nobody Here",
      row: { block: "tracker1", quote: "Reports" },
      mentions: ["ada"],
      mine: true,
    });

    const edited = await tool(grace, "drive_edit_comment", { itemId: item.id, commentId, body: "Checked, thanks." });
    expect(edited.isError).toBe(false);
    const resolved = await tool(grace, "drive_resolve_comment", { itemId: item.id, commentId });
    expect(resolved.value).toMatchObject({ resolved: true });
    const reopened = await tool(grace, "drive_resolve_comment", { itemId: item.id, commentId, reopen: true });
    expect(reopened.value).toMatchObject({ resolved: false });
    const deleted = await tool(grace, "drive_delete_comment", { itemId: item.id, commentId });
    expect(deleted.value).toMatchObject({ deleted: true });
    const after = await tool(grace, "drive_comments", { itemId: item.id });
    expect(after.value?.comments).toEqual([]);
  });

  it("refuses a row comment on a row that does not exist and takes one on a table without types", async () => {
    const { grace, item } = await typedTracker();
    const missing = await tool(grace, "drive_comment", {
      itemId: item.id,
      body: "Here",
      row: { block: "tracker1", row: 9 },
    });
    expect(missing.text).toContain("has no row 9");
    const plain = await newDocument([paragraph("intro1", "Review notes"), trackerTable()]);
    const untyped = await tool(grace, "drive_comment", {
      itemId: plain.id,
      body: "Here",
      row: { block: "tracker1", row: 1 },
    });
    expect(untyped.isError).toBe(false);
    const listed = await tool(grace, "drive_comments", { itemId: plain.id });
    expect(listed.text).toContain("Login page");
  });
});
