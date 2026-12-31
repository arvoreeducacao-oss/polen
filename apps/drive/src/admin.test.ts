import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveAccessList, DriveAuditPage, DriveItem, DrivePolicy } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let pricing: DriveItem;

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"]) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  pricing = (await drive.call("grace", "POST", "/folders", { title: "Pricing", parentId: null })).json as DriveItem;
  await drive.call("grace", "PUT", `/items/${pricing.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "editor",
  });
});

afterAll(async () => {
  await drive.close();
});

const policy = (changes: Partial<DrivePolicy> = {}): DrivePolicy => ({
  sharing: "editors",
  teamFolders: "admins",
  trashDays: 30,
  offlineCopyDays: 30,
  aiReadsDrive: true,
  appWrites: "ask",
  screensReadOnly: false,
  ...changes,
});

describe("Drive administration", () => {
  it("answers only admins", async () => {
    expect((await drive.call("grace", "GET", "/admin/policy")).status).toBe(403);
    expect((await drive.call("grace", "PUT", "/admin/policy", policy({ sharing: "owners" }))).status).toBe(403);
    expect((await drive.call("grace", "GET", "/admin/audit")).status).toBe(403);
  });

  it("starts from the default policy and refuses anything outside the contract", async () => {
    expect(await drive.call("ada", "GET", "/admin/policy")).toEqual({ status: 200, json: policy() });
    expect((await drive.call("ada", "PUT", "/admin/policy", { ...policy(), trashDays: 0 })).status).toBe(400);
    expect((await drive.call("ada", "PUT", "/admin/policy", { ...policy(), publicLinks: true })).status).toBe(400);
  });

  it("lets only owners share when the company says so, and records the change", async () => {
    const lin = await drive.personId("lin");
    expect((await drive.call("lin", "GET", `/items/${pricing.id}/access`)).json).toMatchObject({ canShare: true });

    const saved = await drive.call("ada", "PUT", "/admin/policy", policy({ sharing: "owners" }));
    expect(saved).toEqual({ status: 200, json: policy({ sharing: "owners" }) });
    expect(((await drive.call("lin", "GET", `/items/${pricing.id}/access`)).json as DriveAccessList).canShare).toBe(
      false,
    );
    const refused = await drive.call("lin", "PUT", `/items/${pricing.id}/grants`, {
      principal: { kind: "person", id: lin },
      role: "viewer",
    });
    expect(refused).toEqual({ status: 403, json: { error: "forbidden" } });
    expect(((await drive.call("grace", "GET", `/items/${pricing.id}/access`)).json as DriveAccessList).canShare).toBe(
      true,
    );

    await drive.call("ada", "PUT", "/admin/policy", policy({ sharing: "owners" }));
    const changes = await drive.database.query("SELECT details FROM audit_events WHERE action = 'policy.changed'");
    expect(changes.rows).toEqual([{ details: { sharing: "owners" } }]);
    await drive.call("ada", "PUT", "/admin/policy", policy());
  });

  it("lists the audit log newest first, page by page, with filters", async () => {
    const first = (await drive.call("ada", "GET", "/admin/audit?limit=2")).json as DriveAuditPage;
    expect(first.events).toHaveLength(2);
    expect(first.events[0]?.seq).toBeGreaterThan(first.events[1]?.seq ?? 0);
    expect(first.events[0]).toMatchObject({ action: "policy.changed", actor: { id: await drive.personId("ada") } });
    expect(first.next).toBe(first.events[1]?.seq);

    const second = (await drive.call("ada", "GET", `/admin/audit?limit=2&before=${first.next}`)).json as DriveAuditPage;
    expect(second.events.every((event) => event.seq < (first.next ?? 0))).toBe(true);

    const created = (await drive.call("ada", "GET", `/admin/audit?action=item.created&itemId=${pricing.id}`))
      .json as DriveAuditPage;
    expect(created.events).toEqual([
      expect.objectContaining({
        action: "item.created",
        item: { id: pricing.id, title: "Pricing" },
        actor: expect.objectContaining({ id: await drive.personId("grace") }),
      }),
    ]);
    expect(created.next).toBeNull();
    expect((await drive.call("ada", "GET", "/admin/audit?action=items;drop")).status).toBe(400);
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
  it("tells every person only how long their engine may keep offline copies", async () => {
    expect(await drive.call("grace", "GET", "/client-policy")).toEqual({ status: 200, json: { offlineCopyDays: 30 } });
    await drive.call("ada", "PUT", "/admin/policy", policy({ offlineCopyDays: null }));
    expect((await drive.call("lin", "GET", "/client-policy")).json).toEqual({ offlineCopyDays: null });
    await drive.call("ada", "PUT", "/admin/policy", policy());
  });
});
