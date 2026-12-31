import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveAccessList, DriveItem, DrivePolicy } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let plans: DriveItem;
let drafts: DriveItem;
let final: DriveItem;
let board: DriveItem;
let graceNotes: DriveItem;
let roadmap: DriveItem;
const everyone = "group_everyone_01";

const roadmapPage = new TextEncoder().encode("<html><body>Roadmap</body></html>");
const roadmapRef = blobRefOf(roadmapPage, "index.html", "text/html");

const policy = (sharing: DrivePolicy["sharing"]): DrivePolicy => ({
  sharing,
  teamFolders: "admins",
  trashDays: 30,
  offlineCopyDays: 30,
  aiReadsDrive: true,
  appWrites: "ask",
  screensReadOnly: false,
});

async function folder(who: string, title: string, parentId: string | null): Promise<DriveItem> {
  return (await drive.call(who, "POST", "/folders", { title, parentId })).json as DriveItem;
}

async function parentOf(itemId: string): Promise<string | null> {
  return ((await drive.call("ada", "GET", `/items/${itemId}`)).json as DriveItem).parentId;
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"]) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  await drive.database.query("INSERT INTO groups (id, name) VALUES ($1, 'Everyone')", [everyone]);
  await drive.database.query("INSERT INTO group_members (group_id, person_id) VALUES ($1, $2)", [
    everyone,
    await drive.personId("lin"),
  ]);
  plans = await folder("ada", "Plans", null);
  drafts = await folder("ada", "Drafts", plans.id);
  final = await folder("ada", "Final", plans.id);
  board = await folder("ada", "Board", null);
  await drive.call("ada", "PUT", `/items/${plans.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "editor",
  });
  await drive.call("ada", "PUT", `/items/${board.id}/grants`, {
    principal: { kind: "group", id: everyone },
    role: "viewer",
  });
  await drive.upload("ada", roadmapRef.sha256, roadmapPage);
  roadmap = (
    await drive.call("ada", "POST", "/items", {
      title: "Roadmap",
      parentId: drafts.id,
      manifest: { kind: "artifact", artifactKind: "html", language: null, content: roadmapRef },
    })
  ).json as DriveItem;
  graceNotes = await folder("grace", "Grace notes", null);
  await drive.call("grace", "PUT", `/items/${graceNotes.id}/grants`, {
    principal: { kind: "group", id: everyone },
    role: "viewer",
  });
});

afterAll(async () => {
  await drive.close();
});

describe("moving an item someone else owns", () => {
  it("refuses a move that changes who can see it when only owners may share", async () => {
    await drive.call("ada", "PUT", "/admin/policy", policy("owners"));
    const move = (confirmAccessChange: boolean) =>
      drive.call("grace", "POST", "/move", { itemIds: [roadmap.id], parentId: graceNotes.id, confirmAccessChange });
    expect(await move(false)).toEqual({ status: 403, json: { error: "forbidden" } });
    expect(await move(true)).toEqual({ status: 403, json: { error: "forbidden" } });
    expect(await parentOf(roadmap.id)).toBe(drafts.id);
    expect((await drive.call("lin", "GET", `/items/${roadmap.id}`)).status).toBe(404);
  });

  it("still lets that editor move it where the same people can see it", async () => {
    const moved = await drive.call("grace", "POST", "/move", { itemIds: [roadmap.id], parentId: final.id });
    expect(moved).toEqual({ status: 200, json: { moved: 1 } });
    expect(await parentOf(roadmap.id)).toBe(final.id);
  });

  it("lets the owner change who can see it with a move, after confirming", async () => {
    const move = (parentId: string, confirmAccessChange: boolean) =>
      drive.call("ada", "POST", "/move", { itemIds: [roadmap.id], parentId, confirmAccessChange });
    expect(await move(board.id, false)).toEqual({ status: 409, json: { error: "access_change_unconfirmed" } });
    expect(await move(board.id, true)).toEqual({ status: 200, json: { moved: 1 } });
    expect((await drive.call("lin", "GET", `/items/${roadmap.id}`)).status).toBe(200);
    expect(await move(final.id, true)).toEqual({ status: 200, json: { moved: 1 } });
  });

  it("lets an editor make that move when editors may share, and shows the new folder's owner", async () => {
    await drive.call("ada", "PUT", "/admin/policy", policy("editors"));
    const moved = await drive.call("grace", "POST", "/move", {
      itemIds: [roadmap.id],
      parentId: graceNotes.id,
      confirmAccessChange: true,
    });
    expect(moved).toEqual({ status: 200, json: { moved: 1 } });
    expect((await drive.call("lin", "GET", `/items/${roadmap.id}`)).status).toBe(200);
    const list = (await drive.call("ada", "GET", `/items/${roadmap.id}/access`)).json as DriveAccessList;
    expect(list.owner).toMatchObject({ email: "ada@northwind.example.com" });
    expect(list.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          principal: { kind: "person", id: await drive.personId("grace") },
          email: "grace@northwind.example.com",
          role: "editor",
          inheritedFrom: { id: graceNotes.id, title: "Grace notes" },
        }),
        expect.objectContaining({
          principal: { kind: "group", id: everyone },
          role: "viewer",
          inheritedFrom: { id: graceNotes.id, title: "Grace notes" },
        }),
      ]),
    );
    expect(list.entries).toHaveLength(2);
  });

  it("never lists the item's own owner among the entries", async () => {
    const list = (await drive.call("ada", "GET", `/items/${drafts.id}/access`)).json as DriveAccessList;
    expect(list.entries.map((entry) => entry.email)).toEqual(["grace@northwind.example.com"]);
    expect(list.entries[0]).toMatchObject({ inheritedFrom: { id: plans.id } });
  });

  it("keeps the audit chain whole", async () => {
    expect((await verifyAuditChain(drive.database)).ok).toBe(true);
  });
});
