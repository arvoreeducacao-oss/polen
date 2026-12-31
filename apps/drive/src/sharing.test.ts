import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveAccessList, DriveItem, DrivePersonFaces, DrivePrincipalSummary } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let pricing: DriveItem;
let calculator: DriveItem;
let salesGroup: string;

const artifact = {
  kind: "artifact",
  artifactKind: "html",
  language: null,
  content: blobRefOf(new TextEncoder().encode("<html>calculator</html>"), "index.html", "text/html"),
};

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rui"]);
  for (const who of ["ada", "grace", "lin", "rui"]) await drive.personId(who);
  salesGroup = "group_sales_01";
  await drive.database.query("INSERT INTO groups (id, name) VALUES ($1, 'Sales team')", [salesGroup]);
  await drive.database.query("INSERT INTO group_members (group_id, person_id) VALUES ($1, $2)", [
    salesGroup,
    await drive.personId("lin"),
  ]);
  await drive.upload("ada", artifact.content.sha256, new TextEncoder().encode("<html>calculator</html>"));
  pricing = (await drive.call("ada", "POST", "/folders", { title: "Pricing", parentId: null })).json as DriveItem;
  calculator = (
    await drive.call("ada", "POST", "/items", { title: "Pricing calculator", parentId: pricing.id, manifest: artifact })
  ).json as DriveItem;
});

afterAll(async () => {
  await drive.close();
});

describe("sharing", () => {
  it("shares a folder with a group, and the group reaches what is inside", async () => {
    expect((await drive.call("lin", "GET", `/items/${calculator.id}`)).status).toBe(404);
    const shared = await drive.call("ada", "PUT", `/items/${pricing.id}/grants`, {
      principal: { kind: "group", id: salesGroup },
      role: "editor",
    });
    expect(shared.status).toBe(200);
    expect((await drive.call("lin", "GET", `/items/${calculator.id}`)).json).toMatchObject({
      access: { role: "editor" },
    });
  });

  it("shows the access list with the inherited entry marked, and the owner apart", async () => {
    await drive.call("ada", "PUT", `/items/${calculator.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("grace") },
      role: "commenter",
    });
    const list = (await drive.call("ada", "GET", `/items/${calculator.id}/access`)).json as DriveAccessList;
    expect(list.owner).toMatchObject({ email: "ada@northwind.example.com" });
    expect(list.canShare).toBe(true);
    const group = list.entries.find((entry) => entry.principal.kind === "group");
    expect(group).toMatchObject({ name: "Sales team", members: 1, role: "editor", inheritedFrom: { id: pricing.id } });
    const grace = list.entries.find((entry) => entry.email === "grace@northwind.example.com");
    expect(grace).toMatchObject({ role: "commenter", inheritedFrom: null });
  });

  it("shows each person's photo in the access list and the share search, never a group's", async () => {
    const photo = "https://lh3.googleusercontent.com/a/grace-photo=s96-c";
    const adaPhoto = "https://lh3.googleusercontent.com/a/ada-photo=s96-c";
    await drive.database.query("UPDATE people SET picture = $2 WHERE email = $1", [
      "grace@northwind.example.com",
      photo,
    ]);
    await drive.database.query("UPDATE people SET picture = $2 WHERE email = $1", [
      "ada@northwind.example.com",
      adaPhoto,
    ]);
    const list = (await drive.call("ada", "GET", `/items/${calculator.id}/access`)).json as DriveAccessList;
    expect(list.owner).toEqual({
      id: await drive.personId("ada"),
      name: null,
      email: "ada@northwind.example.com",
      picture: adaPhoto,
    });
    expect(list.entries.find((entry) => entry.email === "grace@northwind.example.com")?.picture).toBe(photo);
    expect(list.entries.find((entry) => entry.principal.kind === "group")).not.toHaveProperty("picture");
    const found = (await drive.call("ada", "GET", "/directory?q=gra")).json.results as DrivePrincipalSummary[];
    expect(found).toEqual([
      expect.objectContaining({ email: "grace@northwind.example.com", picture: photo, members: null }),
    ]);
    expect((await drive.call("ada", "GET", "/directory?q=sal")).json.results).toEqual([
      expect.not.objectContaining({ picture: expect.anything() }),
    ]);
    await drive.database.query("UPDATE people SET picture = NULL");
  });

  it("lists what was shared with a person, through a group too", async () => {
    const forGrace = (await drive.call("grace", "GET", "/shared")).json.items as DriveItem[];
    expect(forGrace.map((item) => item.id)).toEqual([calculator.id]);
    const forLin = (await drive.call("lin", "GET", "/shared")).json.items as DriveItem[];
    expect(forLin.map((item) => item.id)).toEqual([pricing.id]);
    expect((await drive.call("ada", "GET", "/shared")).json.items).toEqual([]);
  });

  it("searches what was shared by title and orders it by date either way", async () => {
    const owner = await drive.personId("ada");
    const grace = await drive.personId("grace");
    const made: DriveItem[] = [];
    for (const [title, at] of [
      ["Renewal 100% plan", "2026-11-20T12:00:00.000Z"],
      ["Renewal risk", "2026-11-22T12:00:00.000Z"],
    ] as const) {
      const item = (await drive.call("ada", "POST", "/folders", { title, parentId: null })).json as DriveItem;
      await drive.database.query("UPDATE items SET updated_at = $2 WHERE id = $1", [item.id, at]);
      await drive.database.query(
        "INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by) VALUES ($1, 'person', $2, 'viewer', $3)",
        [item.id, grace, owner],
      );
      made.push(item);
    }
    const titles = async (query: string) =>
      ((await drive.call("grace", "GET", `/shared?${query}`)).json.items as DriveItem[]).map((item) => item.title);
    expect(await titles("q=renewal")).toEqual(["Renewal risk", "Renewal 100% plan"]);
    expect(await titles("q=RENEWAL&order=oldest")).toEqual(["Renewal 100% plan", "Renewal risk"]);
    expect(await titles("q=100%25")).toEqual(["Renewal 100% plan"]);
    expect(await titles("q=nothing-like-this")).toEqual([]);
    expect((await drive.call("grace", "GET", "/shared?order=sideways")).status).toBe(400);
    for (const item of made) await drive.call("ada", "POST", "/trash", { itemIds: [item.id] });
  });

  it("names the owner of what was shared, so the list can say whose it is", async () => {
    const ada = await drive.database.query("SELECT COALESCE(name, email) AS label FROM people WHERE id = $1", [
      await drive.personId("ada"),
    ]);
    const forGrace = (await drive.call("grace", "GET", "/shared")).json.items as DriveItem[];
    expect(forGrace[0]?.ownerName).toBe(ada.rows[0]?.label);
  });

  it("lets only someone who can share change access", async () => {
    const attempt = await drive.call("grace", "PUT", `/items/${calculator.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("rui") },
      role: "viewer",
    });
    expect(attempt.status).toBe(403);
    const byEditor = await drive.call("lin", "PUT", `/items/${calculator.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("rui") },
      role: "viewer",
    });
    expect(byEditor.status).toBe(200);
    expect((await drive.call("rui", "GET", `/items/${calculator.id}`)).status).toBe(200);
  });

  it("removes access with a null role", async () => {
    await drive.call("ada", "PUT", `/items/${calculator.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("rui") },
      role: null,
    });
    expect((await drive.call("rui", "GET", `/items/${calculator.id}`)).status).toBe(404);
  });

  it("refuses anyone who is not a person or group of the company", async () => {
    expect(
      (
        await drive.call("ada", "PUT", `/items/${calculator.id}/grants`, {
          principal: { kind: "person", id: "person_unknown" },
          role: "viewer",
        })
      ).json,
    ).toEqual({ error: "unknown_principal" });
    expect(
      (
        await drive.call("ada", "PUT", `/items/${calculator.id}/grants`, {
          principal: { kind: "email", id: "joe@outside.example" },
          role: "viewer",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await drive.call("ada", "PUT", `/items/${calculator.id}/grants`, {
          principal: { kind: "person", id: await idOf("ada") },
          role: "viewer",
        })
      ).json,
    ).toEqual({ error: "invalid" });
    await drive.database.query("UPDATE people SET active = false WHERE email = 'rui@northwind.example.com'");
    expect(
      (
        await drive.call("ada", "PUT", `/items/${calculator.id}/grants`, {
          principal: { kind: "person", id: await idOf("rui") },
          role: "viewer",
        })
      ).json,
    ).toEqual({ error: "unknown_principal" });
  });

  it("finds people and groups of the company for the share dialog, and escapes wildcards", async () => {
    const found = (await drive.call("ada", "GET", "/directory?q=sal")).json.results as DrivePrincipalSummary[];
    expect(found.map((entry) => entry.name)).toEqual(["Sales team"]);
    const people = (await drive.call("ada", "GET", "/directory?q=gra")).json.results as DrivePrincipalSummary[];
    expect(people.map((entry) => entry.email)).toEqual(["grace@northwind.example.com"]);
    expect((await drive.call("ada", "GET", "/directory?q=%25")).json.results).toEqual([]);
    expect((await drive.call("ada", "GET", "/directory")).status).toBe(400);
  });

  it("gives the Drive id and the photo of company people by their company id, for their avatars", async () => {
    const photo = "https://lh3.googleusercontent.com/a/grace-photo";
    await drive.database.query("UPDATE people SET org_id = $2, picture = $3 WHERE id = $1", [
      await idOf("grace"),
      "person_grace_0002",
      photo,
    ]);
    await drive.database.query("UPDATE people SET org_id = $2 WHERE id = $1", [await idOf("lin"), "person_lin_00003"]);
    const answer = await drive.call(
      "ada",
      "GET",
      "/people/faces?org=person_grace_0002,person_lin_00003,person_gone_0009",
    );
    const faces = (answer.json as DrivePersonFaces).faces.sort((a, b) => (a.orgId ?? "").localeCompare(b.orgId ?? ""));
    expect(faces).toEqual([
      { orgId: "person_grace_0002", id: await idOf("grace"), picture: photo },
      { orgId: "person_lin_00003", id: await idOf("lin") },
    ]);
    const byDriveId = await drive.call(
      "ada",
      "GET",
      `/people/faces?person=${await idOf("grace")},${await idOf("ada")}`,
    );
    const drawn = (byDriveId.json as DrivePersonFaces).faces.sort((a, b) => a.id.localeCompare(b.id));
    expect(drawn).toEqual(
      [
        { orgId: "person_grace_0002", id: await idOf("grace"), picture: photo },
        { orgId: null, id: await idOf("ada") },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect((await drive.call("ada", "GET", "/people/faces")).status).toBe(400);
    expect((await drive.call("ada", "GET", "/people/faces?org=not%20an%20id")).status).toBe(400);
    await drive.database.query("UPDATE people SET org_id = NULL, picture = NULL WHERE id = ANY($1::text[])", [
      [await idOf("grace"), await idOf("lin")],
    ]);
  });

  it("writes every change of access to the audit log", async () => {
    const actions = await drive.database.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE action IN ('item.shared', 'item.unshared') ORDER BY seq",
    );
    expect(actions.rows.map((row) => row.action)).toEqual([
      "item.shared",
      "item.shared",
      "item.shared",
      "item.unshared",
    ]);
    expect((await verifyAuditChain(drive.database)).ok).toBe(true);
  });
});

async function idOf(who: string): Promise<string> {
  const result = await drive.database.query<{ id: string }>("SELECT id FROM people WHERE email = $1", [
    `${who}@northwind.example.com`,
  ]);
  return result.rows[0]!.id;
}
