import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem, DriveTeamFolders } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

const salesGroup = "group_sales_01";
const financeGroup = "group_finance1";

let drive: TestDrive;

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  await drive.database.query("INSERT INTO groups (id, name) VALUES ($1, 'Sales'), ($2, 'Finance')", [
    salesGroup,
    financeGroup,
  ]);
  await drive.database.query("INSERT INTO group_members (group_id, person_id) VALUES ($1, $2), ($1, $3)", [
    salesGroup,
    await drive.personId("grace"),
    await drive.personId("lin"),
  ]);
});

afterAll(async () => {
  await drive.close();
});

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);

const policy = (teamFolders: "admins" | "everyone") => ({
  sharing: "editors",
  teamFolders,
  trashDays: 30,
  offlineCopyDays: 30,
});

async function teamFolders(who: Who): Promise<DriveTeamFolders> {
  return (await call(who, "GET", "/team-folders")).json as DriveTeamFolders;
}

describe("team folders", () => {
  it("are created by admins for a group, belong to no one, and let the whole group edit", async () => {
    expect(
      await call("grace", "POST", "/folders", { title: "Sales", parentId: null, teamGroupId: salesGroup }),
    ).toEqual({ status: 403, json: { error: "forbidden" } });

    const created = await call("ada", "POST", "/folders", { title: "Sales", parentId: null, teamGroupId: salesGroup });
    expect(created.status).toBe(201);
    const sales = created.json as DriveItem;
    expect(sales).toMatchObject({ teamFolder: true, ownerId: null, parentId: null, access: { owner: false } });

    expect(await teamFolders("grace")).toEqual({
      items: [expect.objectContaining({ id: sales.id, teamName: "Sales", access: { owner: false, role: "editor" } })],
      canCreate: false,
    });
    expect((await call("grace", "GET", `/items/${sales.id}`)).json).toMatchObject({ teamName: "Sales" });
    expect((await teamFolders("ada")).items.map((item) => item.id)).toEqual([sales.id]);
    expect((await teamFolders("ada")).canCreate).toBe(true);
    expect(await call("ada", "GET", `/items/${sales.id}/access`)).toMatchObject({
      json: {
        owner: null,
        entries: expect.arrayContaining([
          expect.objectContaining({ principal: { kind: "group", id: salesGroup }, role: "editor" }),
          expect.objectContaining({ principal: { kind: "person", id: await drive.personId("ada") }, role: "editor" }),
        ]),
      },
    });

    const inside = (await call("lin", "POST", "/folders", { title: "Proposals", parentId: sales.id }))
      .json as DriveItem;
    expect(inside.ownerId).toBe(await drive.personId("lin"));
    expect((await call("lin", "GET", `/items/${inside.id}`)).json).not.toHaveProperty("teamName");
    expect((await call("grace", "GET", `/items/${inside.id}`)).status).toBe(200);
    expect((await call("grace", "GET", "/mine")).json).toEqual({ items: [] });

    const audit = await drive.database.query(
      "SELECT details FROM audit_events WHERE action = 'item.created' AND item_id = $1",
      [sales.id],
    );
    expect(audit.rows).toEqual([{ details: { kind: "folder", teamFolder: true, groupId: salesGroup } }]);
  });

  it("can be created by anyone when the company allows it, only at the top and for a real group", async () => {
    await call("ada", "PUT", "/admin/policy", policy("everyone"));
    const finance = await call("grace", "POST", "/folders", {
      title: "Finance",
      parentId: null,
      teamGroupId: financeGroup,
    });
    expect(finance.status).toBe(201);
    expect((await teamFolders("grace")).items.map((item) => item.title)).toEqual(["Finance", "Sales"]);
    expect((await teamFolders("lin")).items.map((item) => item.title)).toEqual(["Sales"]);

    const sales = (await teamFolders("grace")).items.find((item) => item.title === "Sales");
    expect(
      (await call("grace", "POST", "/folders", { title: "Nested", parentId: sales?.id, teamGroupId: salesGroup }))
        .status,
    ).toBe(400);
    expect(
      (await call("grace", "POST", "/folders", { title: "Ghost", parentId: null, teamGroupId: "group_missing" })).json,
    ).toEqual({ error: "unknown_principal" });
    await call("ada", "PUT", "/admin/policy", policy("admins"));
  });

  it("stay at the top and always keep someone who can edit", async () => {
    const sales = (await teamFolders("grace")).items.find((item) => item.title === "Sales") as DriveItem;
    const drafts = (await call("grace", "POST", "/folders", { title: "Drafts", parentId: null })).json as DriveItem;
    expect(
      (await call("grace", "POST", "/move", { itemIds: [sales.id], parentId: drafts.id, confirmAccessChange: true }))
        .status,
    ).toBe(403);

    const adaId = await drive.personId("ada");
    await call("grace", "PUT", `/items/${sales.id}/grants`, { principal: { kind: "person", id: adaId }, role: null });
    expect(
      await call("grace", "PUT", `/items/${sales.id}/grants`, {
        principal: { kind: "group", id: salesGroup },
        role: null,
      }),
    ).toEqual({ status: 409, json: { error: "last_editor" } });
    expect((await call("grace", "GET", `/items/${sales.id}`)).status).toBe(200);

    expect(
      (
        await call("grace", "PUT", `/items/${sales.id}/grants`, {
          principal: { kind: "group", id: salesGroup },
          role: "viewer",
        })
      ).json,
    ).toEqual({ error: "last_editor" });
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});
