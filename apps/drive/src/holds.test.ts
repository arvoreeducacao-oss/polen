import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveAdminFolders, DriveAdminPeople, DriveHold, DriveHoldList, DriveItem } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { transferDepartedItems } from "./departures.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";
import { purgeExpiredTrash } from "./trash.ts";

type Who = "ada" | "grace" | "lin" | "rita";

let drive: TestDrive;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const folder = async (who: Who, title: string, parentId: string | null = null) =>
  (await call(who, "POST", "/folders", { title, parentId })).json as DriveItem;
const move = (who: Who, itemIds: string[], parentId: string | null) =>
  call(who, "POST", "/move", { itemIds, parentId, confirmAccessChange: true });
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

async function hold(name: string, kind: "person" | "folder", id: string): Promise<DriveHold> {
  const created = await call("ada", "POST", "/admin/holds", { name, target: { kind, id } });
  expect(created.status).toBe(201);
  return created.json as DriveHold;
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rita"]);
  for (const who of ["ada", "grace", "lin", "rita"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  await drive.database.query("UPDATE people SET name = 'Rita Faria' WHERE id = $1", [await drive.personId("rita")]);
});

afterAll(async () => {
  await drive.close();
});

describe("legal holds", () => {
  it("are only for admins, who find people who left and any folder by name", async () => {
    expect((await call("grace", "GET", "/admin/holds")).status).toBe(403);
    expect((await call("grace", "GET", "/admin/people?q=rita")).status).toBe(403);
    const board = await folder("grace", "Board");
    await folder("grace", "Employment claim", board.id);
    await drive.database.query("UPDATE people SET active = false, inactive_since = $2 WHERE id = $1", [
      await drive.personId("rita"),
      daysAgo(3),
    ]);

    const people = (await call("ada", "GET", "/admin/people?q=rita")).json as DriveAdminPeople;
    expect(people.people).toEqual([
      expect.objectContaining({ name: "Rita Faria", active: false, inactiveSince: expect.any(String) }),
    ]);
    const folders = (await call("ada", "GET", "/admin/folders?q=claim")).json as DriveAdminFolders;
    expect(folders.folders).toEqual([
      expect.objectContaining({ title: "Employment claim", path: ["Board"], teamFolder: false }),
    ]);
    expect((await call("ada", "GET", "/admin/folders?q=")).status).toBe(400);
  });

  it("keep a person's items, today's and new ones, from the trash and from passing to the manager", async () => {
    const lin = await drive.personId("lin");
    await drive.database.query("UPDATE people SET manager_id = $2 WHERE id = $1", [lin, await drive.personId("ada")]);
    const notes = await folder("lin", "Lin notes");
    const old = await folder("lin", "Old drafts");
    await call("lin", "POST", "/trash", { itemIds: [old.id] });

    expect(await call("ada", "GET", `/admin/holds/preview?kind=person&id=${lin}`)).toEqual({
      status: 200,
      json: { items: 2, inTrash: 1 },
    });
    const linHold = await hold("Audit 2026", "person", lin);
    expect(linHold).toMatchObject({ target: { kind: "person", person: { id: lin } }, items: 2, inTrash: 1 });

    expect(await call("lin", "POST", "/trash", { itemIds: [notes.id] })).toEqual({
      status: 409,
      json: { error: "held" },
    });
    expect(((await call("lin", "GET", `/items/${notes.id}`)).json as DriveItem).held).toBe(true);
    await call("lin", "PUT", `/items/${notes.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("grace") },
      role: "editor",
    });
    expect(((await call("grace", "GET", `/items/${notes.id}`)).json as DriveItem).held).toBeUndefined();
    const later = await folder("lin", "Written during the hold");
    expect((await call("lin", "POST", "/trash", { itemIds: [later.id] })).status).toBe(409);

    await drive.database.query("UPDATE items SET trashed_at = $2 WHERE trash_root = $1", [old.id, daysAgo(40)]);
    expect(await purgeExpiredTrash(drive.database)).toEqual({ roots: 0, items: 0 });

    await drive.database.query("UPDATE people SET active = false, inactive_since = $2 WHERE id = $1", [
      lin,
      daysAgo(20),
    ]);
    expect(await transferDepartedItems(drive.database)).toEqual({ people: 0, items: 0, waiting: 0 });

    expect((await call("ada", "DELETE", `/admin/holds/${linHold.id}`)).json).toEqual({ released: true });
    expect((await call("ada", "DELETE", `/admin/holds/${linHold.id}`)).status).toBe(404);
    expect(await purgeExpiredTrash(drive.database)).toEqual({ roots: 1, items: 1 });
    expect(await transferDepartedItems(drive.database)).toEqual({ people: 1, items: 2, waiting: 0 });
  });

  it("keep everything inside a folder in place, while the folder itself can still move", async () => {
    const caseFolder = await folder("ada", "Case files");
    const evidence = await folder("ada", "Evidence", caseFolder.id);
    const outside = await folder("ada", "Outside");
    const caseHold = await hold("Employment claim", "folder", caseFolder.id);
    expect(caseHold).toMatchObject({ items: 2, inTrash: 0, target: { folder: { title: "Case files" } } });

    expect((await move("ada", [evidence.id], outside.id)).json).toEqual({ error: "held" });
    expect((await move("ada", [evidence.id], null)).json).toEqual({ error: "held" });
    const inner = await folder("ada", "Interviews", caseFolder.id);
    expect((await move("ada", [inner.id], evidence.id)).status).toBe(200);
    expect((await move("ada", [caseFolder.id], outside.id)).status).toBe(200);
    expect(((await call("ada", "GET", `/items/${inner.id}`)).json as DriveItem).held).toBe(true);
    expect((await call("ada", "POST", "/trash", { itemIds: [inner.id] })).json).toEqual({ error: "held" });
    expect((await call("ada", "POST", "/trash", { itemIds: [outside.id] })).json).toEqual({ error: "held" });

    const second = await hold("Regulator request", "folder", evidence.id);
    await call("ada", "DELETE", `/admin/holds/${caseHold.id}`);
    expect((await call("ada", "POST", "/trash", { itemIds: [inner.id] })).status).toBe(409);
    await call("ada", "DELETE", `/admin/holds/${second.id}`);
    expect((await call("ada", "POST", "/trash", { itemIds: [inner.id] })).status).toBe(200);
  });

  it("are listed newest first, recorded in the audit log, and refuse unknown targets", async () => {
    const report = await folder("grace", "Report");
    await hold("Tax review", "folder", report.id);
    const listed = (await call("ada", "GET", "/admin/holds")).json as DriveHoldList;
    expect(listed.holds.map((entry) => entry.name)).toEqual(["Tax review"]);
    expect(
      (await call("ada", "POST", "/admin/holds", { name: "Ghost", target: { kind: "folder", id: "item_missing" } }))
        .status,
    ).toBe(404);
    expect((await call("ada", "POST", "/admin/holds", { name: "", target: { kind: "person", id: "x" } })).status).toBe(
      400,
    );
    const events = await drive.database.query(
      "SELECT action, details->>'name' AS name FROM audit_events WHERE action LIKE 'hold.%' ORDER BY seq",
    );
    expect(events.rows).toEqual([
      { action: "hold.created", name: "Audit 2026" },
      { action: "hold.released", name: "Audit 2026" },
      { action: "hold.created", name: "Employment claim" },
      { action: "hold.created", name: "Regulator request" },
      { action: "hold.released", name: "Employment claim" },
      { action: "hold.released", name: "Regulator request" },
      { action: "hold.created", name: "Tax review" },
    ]);
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});
