import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveAccessList, DriveItem } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let pricing: DriveItem;

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"]) await drive.personId(who);
  pricing = (await drive.call("ada", "POST", "/folders", { title: "Pricing", parentId: null })).json as DriveItem;
});

afterAll(async () => {
  await drive.close();
});

const access = async (who: string) =>
  (await drive.call(who, "GET", `/items/${pricing.id}/access`)).json as DriveAccessList;

describe("asking for access", () => {
  it("lets someone without access ask, and shows the request only to people who can share", async () => {
    const asked = await drive.call("grace", "POST", `/items/${pricing.id}/access-requests`, { role: "editor" });
    expect(asked).toEqual({ status: 201, json: { requested: true } });
    const forAda = await access("ada");
    expect(forAda.requests).toEqual([
      {
        person: {
          id: await drive.personId("grace"),
          name: expect.any(String),
          email: expect.stringContaining("grace"),
        },
        role: "editor",
        createdAt: expect.any(String),
      },
    ]);
    await drive.call("ada", "PUT", `/items/${pricing.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("lin") },
      role: "viewer",
    });
    expect((await access("lin")).requests).toEqual([]);
  });

  it("asks again with the new role instead of piling up", async () => {
    await drive.call("grace", "POST", `/items/${pricing.id}/access-requests`, { role: "viewer" });
    expect((await access("ada")).requests?.map((request) => request.role)).toEqual(["viewer"]);
  });

  it("clears the request when access is given, and lets the owner dismiss one", async () => {
    await drive.call("ada", "PUT", `/items/${pricing.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("grace") },
      role: "viewer",
    });
    expect((await access("ada")).requests).toEqual([]);

    const other = (await drive.call("ada", "POST", "/folders", { title: "Board prep", parentId: null }))
      .json as DriveItem;
    await drive.call("lin", "POST", `/items/${other.id}/access-requests`, { role: "viewer" });
    const refused = await drive.call(
      "lin",
      "DELETE",
      `/items/${other.id}/access-requests/${await drive.personId("lin")}`,
    );
    expect(refused.status).toBe(404);
    const dismissed = await drive.call(
      "ada",
      "DELETE",
      `/items/${other.id}/access-requests/${await drive.personId("lin")}`,
    );
    expect(dismissed.status).toBe(200);
    expect((dismissed.json as DriveAccessList).requests).toEqual([]);
  });

  it("refuses a request from someone who already has access, or for an item that does not exist", async () => {
    expect(await drive.call("ada", "POST", `/items/${pricing.id}/access-requests`, { role: "viewer" })).toEqual({
      status: 409,
      json: { error: "already_has_access" },
    });
    expect(
      (await drive.call("grace", "POST", "/items/item_missing_0001/access-requests", { role: "viewer" })).status,
    ).toBe(404);
    expect((await drive.call("grace", "POST", `/items/${pricing.id}/access-requests`, { role: "owner" })).status).toBe(
      400,
    );
  });

  it("records every request and dismissal in the audit log", async () => {
    const actions = (
      await drive.database.query(
        "SELECT action FROM audit_events WHERE action IN ('access.requested', 'access.request_dismissed') ORDER BY seq",
      )
    ).rows.map((row) => row.action);
    expect(actions).toEqual(["access.requested", "access.requested", "access.requested", "access.request_dismissed"]);
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});
