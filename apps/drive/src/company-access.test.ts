import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  DriveAccessList,
  DriveAnswerRead,
  DriveItem,
  DriveSearchResults,
  ServiceNotification,
} from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { loadItem } from "./items.ts";
import { indexPendingItems } from "./search.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let handbook: DriveItem;
let onboarding: DriveItem;
const notices: ServiceNotification[] = [];

const everyone = { kind: "company", id: "everyone" };

const message = (id: string, role: "user" | "assistant", text: string) => ({
  id,
  role,
  text,
  attachments: [],
  model: null,
  createdAt: "2026-11-25T12:00:00.000Z",
});

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "newcomer"], {
    notifier: { send: (event) => notices.push(event) },
  });
  for (const who of ["ada", "grace", "lin"]) await drive.personId(who);
  handbook = (await drive.call("ada", "POST", "/folders", { title: "Handbook", parentId: null })).json as DriveItem;
  onboarding = (
    await drive.call("ada", "POST", "/items", {
      title: "Onboarding guide",
      parentId: handbook.id,
      manifest: {
        kind: "conversation",
        messages: [
          message("m1", "user", "How do I ask for a laptop?"),
          message("m2", "assistant", "Open a ticket in the equipment queue."),
        ],
      },
    })
  ).json as DriveItem;
});

afterAll(async () => {
  await drive.close();
});

describe("access for the whole company", () => {
  it("opens a folder and what is inside to everyone who signs in, today and later, read only", async () => {
    expect((await drive.call("grace", "GET", `/items/${onboarding.id}`)).status).toBe(404);
    const opened = await drive.call("ada", "PUT", `/items/${handbook.id}/grants`, {
      principal: everyone,
      role: "viewer",
    });
    expect(opened.status).toBe(200);
    expect((await drive.call("grace", "GET", `/items/${onboarding.id}`)).json).toMatchObject({
      access: { owner: false, role: "viewer" },
    });
    expect((await drive.call("newcomer", "GET", `/items/${onboarding.id}`)).json).toMatchObject({
      access: { role: "viewer" },
    });
    expect(
      (await drive.call("grace", "PUT", `/items/${handbook.id}/grants`, { principal: everyone, role: "editor" }))
        .status,
    ).toBe(403);
    expect(notices).toEqual([]);
  });

  it("names nothing outside the company and no other id", async () => {
    for (const principal of [
      { kind: "company", id: "outside.example" },
      { kind: "company" },
      { kind: "domain", id: "northwind.example.com" },
      { kind: "anyone", id: "everyone" },
    ]) {
      expect(
        (await drive.call("ada", "PUT", `/items/${handbook.id}/grants`, { principal, role: "viewer" })).status,
      ).toBe(400);
    }
    await expect(
      drive.database.query(
        "INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by) VALUES ($1, 'company', 'outside', 'viewer', $2)",
        [handbook.id, await drive.personId("ada")],
      ),
    ).rejects.toThrow();
  });

  it("leaves out people who left and people outside the company domains", async () => {
    const lin = await drive.personId("lin");
    expect((await loadItem(drive.database, lin, onboarding.id))?.rank).toBe(1);
    await drive.database.query("UPDATE people SET active = false WHERE id = $1", [lin]);
    expect((await loadItem(drive.database, lin, onboarding.id))?.rank).toBeNull();
    await drive.database.query("UPDATE people SET active = true WHERE id = $1", [lin]);
    expect((await drive.call("outsider", "GET", `/items/${onboarding.id}`)).status).toBe(401);
  });

  it("shows the company in the access list, inherited inside the folder, and counts it in who sees", async () => {
    const folderList = (await drive.call("ada", "GET", `/items/${handbook.id}/access`)).json as DriveAccessList;
    expect(folderList.company).toEqual({ role: "viewer", people: 4, inheritedFrom: null });
    expect(folderList.entries).toEqual([]);
    const itemList = (await drive.call("grace", "GET", `/items/${onboarding.id}/access`)).json as DriveAccessList;
    expect(itemList.company).toEqual({
      role: "viewer",
      people: 4,
      inheritedFrom: { id: handbook.id, title: "Handbook" },
    });
    expect(itemList.canShare).toBe(false);
    const mine = (await drive.call("ada", "GET", "/mine")).json as { items: DriveItem[] };
    expect(mine.items.find((item) => item.id === handbook.id)?.readers).toMatchObject({
      count: 3,
      company: true,
      companyRole: "viewer",
    });
    const companyGrant = "UPDATE grants SET role = $2 WHERE item_id = $1 AND principal_kind = 'company'";
    await drive.database.query(companyGrant, [handbook.id, "commenter"]);
    const commenting = (await drive.call("ada", "GET", "/mine")).json as { items: DriveItem[] };
    expect(commenting.items.find((item) => item.id === handbook.id)?.readers?.companyRole).toBe("commenter");
    await drive.database.query(companyGrant, [handbook.id, "viewer"]);
    const shared = (await drive.call("grace", "GET", "/shared")).json as { items: DriveItem[] };
    expect(shared.items).toEqual([]);
  });

  it("lets the people who can open it find it and let their AI read it", async () => {
    await indexPendingItems(drive.database, drive.blobs);
    const found = (await drive.call("newcomer", "GET", "/search?q=laptop")).json as DriveSearchResults;
    expect(found.results.map((result) => result.item.id)).toEqual([onboarding.id]);
    const read = (await drive.call("newcomer", "GET", `/answers/items/${onboarding.id}`)).json as DriveAnswerRead;
    expect(read.text).toContain("Open a ticket in the equipment queue.");
  });

  it("gives editing to the whole company when the owner picks it, and takes it back", async () => {
    await drive.call("ada", "PUT", `/items/${handbook.id}/grants`, { principal: everyone, role: "editor" });
    expect((await drive.call("lin", "GET", `/items/${handbook.id}`)).json).toMatchObject({
      access: { role: "editor" },
    });
    const closed = await drive.call("ada", "PUT", `/items/${handbook.id}/grants`, { principal: everyone, role: null });
    expect((closed.json as DriveAccessList).company).toBeNull();
    expect((await drive.call("newcomer", "GET", `/items/${onboarding.id}`)).status).toBe(404);
    const audit = await drive.database.query(
      "SELECT actor_id, action, details FROM audit_events WHERE item_id = $1 AND action IN ('item.shared', 'item.unshared') ORDER BY seq",
      [handbook.id],
    );
    const ada = await drive.personId("ada");
    expect(audit.rows).toEqual([
      {
        actor_id: ada,
        action: "item.shared",
        details: { principalKind: "company", principalId: "everyone", role: "viewer" },
      },
      {
        actor_id: ada,
        action: "item.shared",
        details: { principalKind: "company", principalId: "everyone", role: "editor" },
      },
      {
        actor_id: ada,
        action: "item.unshared",
        details: { principalKind: "company", principalId: "everyone", role: null },
      },
    ]);
  });

  it("closes everything in the trash to the company too", async () => {
    await drive.call("ada", "PUT", `/items/${handbook.id}/grants`, { principal: everyone, role: "viewer" });
    expect((await drive.call("grace", "GET", `/items/${onboarding.id}`)).status).toBe(200);
    expect((await drive.call("ada", "POST", "/trash", { itemIds: [handbook.id] })).status).toBe(200);
    expect((await drive.call("grace", "GET", `/items/${onboarding.id}`)).status).toBe(404);
    const found = (await drive.call("grace", "GET", "/search?q=laptop")).json as DriveSearchResults;
    expect(found.results).toEqual([]);
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});
