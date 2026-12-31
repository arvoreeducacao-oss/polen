import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem, DriveTrash } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";
import { purgeExpiredTrash } from "./trash.ts";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;

const page = new TextEncoder().encode("<html><body>Quarterly pricing</body></html>");
const pageRef = blobRefOf(page, "index.html", "text/html");
const artifact = { kind: "artifact", artifactKind: "html", language: null, content: pageRef };

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await drive.upload("ada", pageRef.sha256, page);
});

afterAll(async () => {
  await drive.close();
});

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);

async function folder(who: Who, title: string, parentId: string | null = null): Promise<DriveItem> {
  return (await call(who, "POST", "/folders", { title, parentId })).json as DriveItem;
}

async function share(itemId: string, owner: Who, to: Who, role: "viewer" | "editor") {
  await call(owner, "PUT", `/items/${itemId}/grants`, {
    principal: { kind: "person", id: await drive.personId(to) },
    role,
  });
}

async function titles(who: Who, path: string): Promise<string[]> {
  const listed = (await call(who, "GET", path)).json as { items: DriveItem[] };
  return listed.items.map((item) => item.title);
}

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

describe("the Drive trash", () => {
  it("takes a folder with everything inside, out of sight of everyone it was shared with", async () => {
    const pricing = await folder("ada", "Pricing 2027");
    const drafts = await folder("ada", "Drafts", pricing.id);
    const proposal = (
      await call("ada", "POST", "/items", { title: "Proposal", parentId: drafts.id, manifest: artifact })
    ).json as DriveItem;
    await share(pricing.id, "ada", "grace", "editor");

    expect((await call("grace", "POST", "/trash", { itemIds: [pricing.id] })).status).toBe(403);
    expect(await call("ada", "POST", "/trash", { itemIds: [pricing.id, proposal.id] })).toEqual({
      status: 200,
      json: { trashed: 1 },
    });

    expect(await titles("ada", "/mine")).not.toContain("Pricing 2027");
    expect((await call("ada", "GET", `/items/${proposal.id}`)).status).toBe(404);
    expect((await call("grace", "GET", `/items/${drafts.id}`)).status).toBe(404);
    expect(await titles("grace", "/shared")).not.toContain("Pricing 2027");

    const trash = (await call("ada", "GET", "/trash")).json as DriveTrash;
    expect(trash.trashDays).toBe(30);
    expect(trash.items.map((item) => item.title)).toEqual(["Pricing 2027"]);
    expect(trash.items[0]?.trashedAt).not.toBeNull();
    expect(((await call("grace", "GET", "/trash")).json as DriveTrash).items).toEqual([]);

    const audit = await drive.database.query("SELECT details FROM audit_events WHERE action = 'item.trashed'");
    expect(audit.rows).toEqual([{ details: { items: 3 } }]);
  });

  it("gives back to their owners the items other people put in the folder", async () => {
    const board = await folder("ada", "Board");
    await share(board.id, "ada", "grace", "editor");
    const notes = await folder("grace", "Grace notes", board.id);
    const agenda = await folder("ada", "Agenda", notes.id);

    await call("ada", "POST", "/trash", { itemIds: [board.id] });

    expect(await titles("grace", "/mine")).toContain("Grace notes");
    expect(((await call("grace", "GET", `/items/${notes.id}`)).json as DriveItem).parentId).toBeNull();
    expect(await titles("grace", `/folders/${notes.id}/children`)).toEqual(["Agenda"]);
    expect(((await call("ada", "GET", `/items/${agenda.id}`)).json as DriveItem).parentId).toBe(notes.id);
    const moved = await drive.database.query(
      "SELECT item_id, details FROM audit_events WHERE action = 'item.moved' AND details->>'reason' = 'trash'",
    );
    expect(moved.rows).toEqual([{ item_id: notes.id, details: { from: board.id, to: null, reason: "trash" } }]);
  });

  it("puts things back where they were, or in My files when that place is gone", async () => {
    const reports = await folder("ada", "Reports");
    const weekly = await folder("ada", "Weekly", reports.id);
    await share(reports.id, "ada", "lin", "viewer");

    await call("ada", "POST", "/trash", { itemIds: [weekly.id] });
    await call("ada", "POST", "/trash", { itemIds: [reports.id] });
    expect((await call("lin", "POST", `/trash/${reports.id}/restore`)).status).toBe(404);
    expect((await call("ada", "POST", `/trash/${weekly.id}/restore`)).json).toMatchObject({
      title: "Weekly",
      parentId: null,
      trashedAt: null,
    });

    await call("ada", "POST", "/trash", { itemIds: [weekly.id] });
    expect((await call("ada", "POST", `/trash/${reports.id}/restore`)).json).toMatchObject({ trashedAt: null });
    expect((await call("lin", "GET", `/items/${reports.id}`)).status).toBe(200);
    expect((await call("ada", "POST", `/trash/${reports.id}/restore`)).status).toBe(404);

    const restored = await drive.database.query(
      "SELECT details FROM audit_events WHERE action = 'item.restored' ORDER BY seq",
    );
    expect(restored.rows).toEqual([{ details: { items: 1, to: null } }, { details: { items: 1, to: null } }]);
  });

  it("deletes for good what stayed longer than the company allows, with its versions and access", async () => {
    const old = await folder("lin", "Old budget");
    const inside = (await call("ada", "POST", "/items", { title: "Old plan", parentId: null, manifest: artifact }))
      .json as DriveItem;
    await share(old.id, "lin", "grace", "viewer");
    const recent = await folder("lin", "Recent budget");
    await call("lin", "POST", "/trash", { itemIds: [old.id, recent.id] });
    await call("ada", "POST", "/trash", { itemIds: [inside.id] });
    await drive.database.query("UPDATE items SET trashed_at = $2 WHERE trash_root = $1", [old.id, daysAgo(31)]);
    await drive.database.query("UPDATE items SET trashed_at = $2 WHERE trash_root = $1", [inside.id, daysAgo(10)]);

    expect(await purgeExpiredTrash(drive.database)).toEqual({ roots: 1, items: 1 });
    expect((await drive.database.query("SELECT 1 FROM items WHERE id = $1", [old.id])).rows).toEqual([]);
    expect((await drive.database.query("SELECT 1 FROM grants WHERE item_id = $1", [old.id])).rows).toEqual([]);
    expect(((await call("lin", "GET", "/trash")).json as DriveTrash).items.map((item) => item.title)).toEqual([
      "Recent budget",
    ]);

    await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
    await call("ada", "PUT", "/admin/policy", {
      sharing: "editors",
      teamFolders: "admins",
      trashDays: 7,
      offlineCopyDays: 30,
    });
    expect(await purgeExpiredTrash(drive.database)).toEqual({ roots: 1, items: 1 });
    expect((await drive.database.query("SELECT 1 FROM versions WHERE item_id = $1", [inside.id])).rows).toEqual([]);
    expect((await drive.database.query("SELECT 1 FROM version_blobs WHERE item_id = $1", [inside.id])).rows).toEqual(
      [],
    );

    const purged = await drive.database.query(
      "SELECT item_id, actor_id, details FROM audit_events WHERE action = 'item.purged' ORDER BY seq",
    );
    expect(purged.rows).toEqual([
      { item_id: old.id, actor_id: null, details: { items: 1, title: "Old budget", trashDays: 30 } },
      { item_id: inside.id, actor_id: null, details: { items: 1, title: "Old plan", trashDays: 7 } },
    ]);
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});
