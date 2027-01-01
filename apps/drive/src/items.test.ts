import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;
let database: TestDrive["database"];

const calculatorPage = new TextEncoder().encode("<html><body>Pricing calculator</body></html>");
const calculatorRef = blobRefOf(calculatorPage, "index.html", "text/html");

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  database = drive.database;
  await drive.upload("ada", calculatorRef.sha256, calculatorPage);
});

afterAll(async () => {
  await drive.close();
});

function call(who: Who, method: string, path: string, payload?: unknown) {
  return drive.call(who, method, path, payload);
}

function personId(who: Who): Promise<string> {
  return drive.personId(who);
}

async function grant(itemId: string, who: Who, role: "viewer" | "commenter" | "editor") {
  await database.query(
    `INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by)
     VALUES ($1, 'person', $2, $3, $4)
     ON CONFLICT (item_id, principal_kind, principal_id) DO UPDATE SET role = EXCLUDED.role`,
    [itemId, await personId(who), role, await personId("ada")],
  );
}

const conversation = {
  kind: "conversation",
  messages: [
    {
      id: "m1",
      role: "user",
      text: "Break churn down by plan.",
      attachments: [],
      model: null,
      createdAt: "2026-11-25T12:00:00.000Z",
    },
  ],
};

const artifact = {
  kind: "artifact",
  artifactKind: "html",
  language: null,
  content: calculatorRef,
};

let pricing: DriveItem;
let boardPrep: DriveItem;
let chat: DriveItem;
let calculator: DriveItem;

describe("folders and items", () => {
  it("lets a person create a folder in their own files and move a chat into it", async () => {
    const folder = await call("ada", "POST", "/folders", { title: "Pricing", parentId: null });
    expect(folder.status).toBe(201);
    pricing = folder.json as unknown as DriveItem;
    expect(pricing).toMatchObject({ kind: "folder", access: { owner: true }, teamFolder: false });

    boardPrep = (await call("ada", "POST", "/folders", { title: "Board prep", parentId: null }))
      .json as unknown as DriveItem;

    const moved = await call("ada", "POST", "/items", {
      title: "Churn by plan, Q3",
      parentId: pricing.id,
      manifest: conversation,
    });
    expect(moved.status).toBe(201);
    chat = moved.json as unknown as DriveItem;
    expect(chat).toMatchObject({ kind: "conversation", currentVersion: 1, parentId: pricing.id });

    calculator = (
      await call("ada", "POST", "/items", { title: "Pricing calculator", parentId: pricing.id, manifest: artifact })
    ).json as unknown as DriveItem;

    await call("ada", "POST", "/items", { title: "Loose notes", parentId: null, manifest: conversation });

    const mine = (await call("ada", "GET", "/mine")).json.items as DriveItem[];
    expect(mine.map((item) => item.kind)).toEqual(["folder", "folder", "conversation"]);
    expect(mine.map((item) => item.title).sort()).toEqual(["Board prep", "Loose notes", "Pricing"]);
    const children = await call("ada", "GET", `/folders/${pricing.id}/children`);
    expect((children.json.items as DriveItem[]).map((item) => item.title).sort()).toEqual([
      "Churn by plan, Q3",
      "Pricing calculator",
    ]);
    const version = await call("ada", "GET", `/items/${chat.id}/versions/1`);
    expect(version.json).toMatchObject({ number: 1, manifest: { kind: "conversation" } });
  });

  it("hides an item from people with no access, without saying it exists", async () => {
    expect((await call("grace", "GET", `/items/${chat.id}`)).status).toBe(404);
    expect((await call("grace", "GET", `/folders/${pricing.id}/children`)).status).toBe(404);
    expect((await call("grace", "GET", `/items/${chat.id}/versions/1`)).status).toBe(404);
  });

  it("gives a viewer of the folder read access to what is inside, and nothing more", async () => {
    await grant(pricing.id, "grace", "viewer");
    const item = await call("grace", "GET", `/items/${calculator.id}`);
    expect(item.json).toMatchObject({ access: { owner: false, role: "viewer" } });
    expect((await call("grace", "PATCH", `/items/${calculator.id}`, { title: "Renamed" })).status).toBe(403);
    expect(
      (await call("grace", "POST", `/items/${calculator.id}/versions`, { baseVersion: 1, manifest: artifact })).status,
    ).toBe(403);
  });

  it("lets an editor change an artifact, and refuses a change built on an old version", async () => {
    await grant(pricing.id, "grace", "editor");
    const next = await call("grace", "POST", `/items/${calculator.id}/versions`, {
      baseVersion: 1,
      manifest: artifact,
    });
    expect(next.status).toBe(201);
    expect(next.json).toMatchObject({ currentVersion: 2 });
    const stale = await call("ada", "POST", `/items/${calculator.id}/versions`, { baseVersion: 1, manifest: artifact });
    expect(stale).toEqual({ status: 409, json: { error: "version_conflict" } });
  });

  it("lets only the owner keep a conversation going, even with an editor role", async () => {
    expect(
      (await call("grace", "POST", `/items/${chat.id}/versions`, { baseVersion: 1, manifest: conversation })).status,
    ).toBe(403);
    expect(
      (await call("ada", "POST", `/items/${chat.id}/versions`, { baseVersion: 1, manifest: conversation })).status,
    ).toBe(201);
  });

  it("lets the folder owner see what an editor created inside it", async () => {
    await drive.upload("grace", calculatorRef.sha256, calculatorPage);
    const draft = await call("grace", "POST", "/items", {
      title: "Grace draft",
      parentId: pricing.id,
      manifest: artifact,
    });
    expect(draft.status).toBe(201);
    const id = (draft.json as unknown as DriveItem).id;
    expect((await call("ada", "GET", `/items/${id}`)).json).toMatchObject({ access: { owner: false, role: "editor" } });
    expect((await call("lin", "GET", `/items/${id}`)).status).toBe(404);
  });

  it("says what kind of file an artifact is, in a list and on its own", async () => {
    const children = (await call("ada", "GET", `/folders/${pricing.id}/children`)).json.items as DriveItem[];
    expect(children.find((item) => item.id === calculator.id)).toMatchObject({ artifactKind: "html" });
    expect((await call("ada", "GET", `/items/${calculator.id}`)).json).toMatchObject({ artifactKind: "html" });
    const others = children.filter((item) => item.kind !== "artifact");
    expect(others.length).toBeGreaterThan(0);
    for (const item of others) expect(item.artifactKind).toBeUndefined();
  });

  it("says who changed each item last and how many items each folder holds", async () => {
    const children = (await call("ada", "GET", `/folders/${pricing.id}/children`)).json.items as DriveItem[];
    const graceDraft = children.find((item) => item.title === "Grace draft");
    expect(graceDraft).toMatchObject({ editorId: await personId("grace") });
    expect(graceDraft?.editorName).toBeTruthy();
    const mine = (await call("ada", "GET", "/mine")).json.items as DriveItem[];
    expect(mine.find((item) => item.id === pricing.id)?.childCount).toBe(3);
    expect(mine.find((item) => item.id === boardPrep.id)?.childCount).toBe(0);
    expect(mine.find((item) => item.kind === "conversation")?.childCount).toBeUndefined();
  });

  it("sends the photo of the owner and of whoever changed the item last, when the directory has a safe one", async () => {
    const photo = "https://lh3.googleusercontent.com/a/grace-photo=s96-c";
    await database.query("UPDATE people SET picture = $2 WHERE id = $1", [await personId("grace"), photo]);
    await database.query("UPDATE people SET picture = 'javascript:alert(1)' WHERE id = $1", [await personId("ada")]);
    const children = (await call("ada", "GET", `/folders/${pricing.id}/children`)).json.items as DriveItem[];
    const graceDraft = children.find((item) => item.title === "Grace draft");
    expect(graceDraft?.editorPicture).toBe(photo);
    const adaId = await personId("ada");
    const byAda = children.filter((item) => item.editorId === adaId || item.ownerId === adaId);
    expect(byAda.length).toBeGreaterThan(0);
    for (const item of byAda) {
      if (item.editorId === adaId) expect(item.editorPicture).toBeUndefined();
      if (item.ownerId === adaId) expect(item.ownerPicture).toBeUndefined();
    }
    await database.query("UPDATE people SET picture = NULL WHERE id = ANY($1)", [
      [await personId("grace"), await personId("ada")],
    ]);
  });

  it("refuses a version whose kind does not match the item, and a body that is not valid", async () => {
    expect(
      (await call("ada", "POST", `/items/${calculator.id}/versions`, { baseVersion: 2, manifest: conversation }))
        .status,
    ).toBe(400);
    expect((await call("ada", "POST", "/folders", { title: "" })).status).toBe(400);
    expect(
      (await call("ada", "POST", "/folders", { title: "Team", parentId: null, teamGroupId: "group_sales01" })).status,
    ).toBe(403);
  });
});

describe("moving", () => {
  it("asks before a move that changes who can see the item", async () => {
    const refused = await call("ada", "POST", "/move", { itemIds: [calculator.id], parentId: boardPrep.id });
    expect(refused).toEqual({ status: 409, json: { error: "access_change_unconfirmed" } });
    expect((await call("grace", "GET", `/items/${calculator.id}`)).status).toBe(200);
    const moved = await call("ada", "POST", "/move", {
      itemIds: [calculator.id],
      parentId: boardPrep.id,
      confirmAccessChange: true,
    });
    expect(moved).toEqual({ status: 200, json: { moved: 1 } });
    expect((await call("grace", "GET", `/items/${calculator.id}`)).status).toBe(404);
  });

  it("refuses to move a folder into itself or into its own subfolder", async () => {
    const inner = (await call("ada", "POST", "/folders", { title: "Inner", parentId: boardPrep.id }))
      .json as unknown as DriveItem;
    expect((await call("ada", "POST", "/move", { itemIds: [boardPrep.id], parentId: inner.id })).status).toBe(400);
    expect((await call("ada", "POST", "/move", { itemIds: [boardPrep.id], parentId: boardPrep.id })).status).toBe(400);
  });

  it("does not let someone who is not the owner move an item out to their own files", async () => {
    expect((await call("grace", "POST", "/move", { itemIds: [chat.id], parentId: null })).status).toBe(403);
  });

  it("keeps the audit chain whole after all of it", async () => {
    expect((await verifyAuditChain(database)).ok).toBe(true);
    const actions = await database.query<{ action: string }>(
      "SELECT DISTINCT action FROM audit_events WHERE action LIKE 'item.%' ORDER BY action",
    );
    expect(actions.rows.map((row) => row.action)).toEqual(["item.created", "item.moved", "item.version_added"]);
  });
});
