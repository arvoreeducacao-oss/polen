import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { DeviceCallVerifier, deviceHeader } from "@polen/identity/device";
import type { Database } from "@polen/service";
import type { DirectoryChange, DirectoryPage } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { DirectorySync, directoryPath } from "./directory-sync.ts";
import { openTestDatabase } from "./test-database.ts";

const orgMaster = randomBytes(32);
const orgUrl = "http://moss-org.moss.svc:8100";
const databases: Database[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) await database.close();
});

const person = (
  id: string,
  email: string,
  extra: Partial<{ active: boolean; role: "admin" | "member"; managerId: string | null; picture: string | null }> = {},
) =>
  ({
    kind: "person",
    person: { id, email, sub: null, name: email.split("@")[0] ?? null, active: true, role: "member", ...extra },
  }) satisfies DirectoryChange;

function fakeOrg(changes: DirectoryChange[]) {
  const log = [...changes];
  const verifier = new DeviceCallVerifier({
    keyFor: (device) =>
      device.kind === "service" && device.name === "drive" ? deriveServiceKey(orgMaster, "drive") : null,
    firstUse: async () => true,
  });
  const asked: number[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const target = `${url.pathname}${url.search}`;
    const signed = await verifier.verify({
      method: "GET",
      target,
      body: "",
      header: new Headers(init?.headers).get(deviceHeader),
    });
    if (!signed.ok || url.pathname !== directoryPath) return Response.json({ error: "signed_out" }, { status: 401 });
    const after = Number(url.searchParams.get("after"));
    const limit = Number(url.searchParams.get("limit"));
    asked.push(after);
    const rows = log.map((change, index) => ({ seq: index + 1, ...change })).filter((row) => row.seq > after);
    const page = rows.slice(0, limit);
    return Response.json({
      seq: page.at(-1)?.seq ?? after,
      more: rows.length > limit,
      changes: page,
    } satisfies DirectoryPage);
  }) as typeof fetch;
  return { log, asked, fetchImpl };
}

async function setup(changes: DirectoryChange[], options: { pageSize?: number; key?: Buffer } = {}) {
  const database = await openTestDatabase();
  databases.push(database);
  const org = fakeOrg(changes);
  const sync = new DirectorySync({
    sql: database,
    orgUrl,
    orgKey: options.key ?? deriveServiceKey(orgMaster, "drive"),
    allowedDomains: ["northwind.example.com"],
    fetch: org.fetchImpl,
    pageSize: options.pageSize,
  });
  const people = async () =>
    (await database.query("SELECT email, name, active, role, org_id FROM people ORDER BY email")).rows;
  const members = async () =>
    (
      await database.query(
        "SELECT g.name, p.email FROM group_members m JOIN groups g ON g.id = m.group_id JOIN people p ON p.id = m.person_id ORDER BY g.name, p.email",
      )
    ).rows;
  const cursor = async () => Number((await database.query("SELECT seq FROM directory_cursor")).rows[0]?.seq);
  return { database, org, sync, people, members, cursor };
}

describe("the Drive's copy of the company directory", () => {
  it("copies people, groups and members, page by page, and remembers where it stopped", async () => {
    const { database, org, sync, people, members, cursor } = await setup(
      [
        person("person_ada_0001", "Ada@Northwind.example.com", { role: "admin" }),
        person("person_bru_0002", "bruno@northwind.example.com"),
        { kind: "group", group: { id: "group_sales_01", name: "Sales" } },
        { kind: "member_added", groupId: "group_sales_01", personId: "person_ada_0001" },
        { kind: "member_added", groupId: "group_sales_01", personId: "person_bru_0002" },
      ],
      { pageSize: 2 },
    );
    expect(await sync.syncOnce()).toEqual({ ok: true, applied: 5, seq: 5 });
    expect(org.asked).toEqual([0, 2, 4]);
    expect(await people()).toEqual([
      { email: "ada@northwind.example.com", name: "Ada", active: true, role: "admin", org_id: "person_ada_0001" },
      { email: "bruno@northwind.example.com", name: "bruno", active: true, role: "member", org_id: "person_bru_0002" },
    ]);
    expect(await members()).toEqual([
      { name: "Sales", email: "ada@northwind.example.com" },
      { name: "Sales", email: "bruno@northwind.example.com" },
    ]);
    expect(await cursor()).toBe(5);

    org.log.push({ kind: "member_removed", groupId: "group_sales_01", personId: "person_bru_0002" });
    org.log.push(person("person_bru_0002", "bruno@northwind.example.com", { active: false }));
    expect(await sync.syncOnce()).toEqual({ ok: true, applied: 2, seq: 7 });
    expect(await members()).toEqual([{ name: "Sales", email: "ada@northwind.example.com" }]);
    expect((await people())[1]).toMatchObject({ email: "bruno@northwind.example.com", active: false });
    const since = async () =>
      (await database.query("SELECT inactive_since FROM people WHERE org_id = 'person_bru_0002'")).rows[0]
        ?.inactive_since;
    const left = await since();
    expect(left).not.toBeNull();
    org.log.push(person("person_bru_0002", "bruno@northwind.example.com", { active: false }));
    await sync.syncOnce();
    expect(await since()).toEqual(left);
    org.log.push(person("person_bru_0002", "bruno@northwind.example.com"));
    await sync.syncOnce();
    expect(await since()).toBeNull();
  });

  it("copies each person's photo, follows a change, and treats a feed without photos as none", async () => {
    const photo = "https://lh3.googleusercontent.com/a/ada-photo=s96-c";
    const { database, org, sync } = await setup([
      person("person_ada_0001", "ada@northwind.example.com", { picture: photo }),
      person("person_bru_0002", "bruno@northwind.example.com"),
    ]);
    await database.query(
      "INSERT INTO people (id, email, name) VALUES ('drive_lin_0003', 'lin@northwind.example.com', 'Lin')",
    );
    org.log.push(person("person_lin_0003", "lin@northwind.example.com", { picture: photo }));
    const pictures = async () =>
      (await database.query("SELECT email, picture FROM people ORDER BY email")).rows.map((row) => [
        row.email,
        row.picture,
      ]);
    expect(await sync.syncOnce()).toEqual({ ok: true, applied: 3, seq: 3 });
    expect(await pictures()).toEqual([
      ["ada@northwind.example.com", photo],
      ["bruno@northwind.example.com", null],
      ["lin@northwind.example.com", photo],
    ]);

    org.log.push(person("person_ada_0001", "ada@northwind.example.com", { picture: `${photo}-new` }));
    org.log.push(person("person_lin_0003", "lin@northwind.example.com"));
    org.log.push(person("person_bru_0002", "bruno@northwind.example.com", { picture: "javascript:alert(1)" }));
    expect(await sync.syncOnce()).toEqual({ ok: true, applied: 3, seq: 6 });
    expect(await pictures()).toEqual([
      ["ada@northwind.example.com", `${photo}-new`],
      ["bruno@northwind.example.com", null],
      ["lin@northwind.example.com", null],
    ]);
  });

  it("matches a person the Drive already knows by email, and follows an email change", async () => {
    const { database, org, sync, people } = await setup([person("person_ada_0001", "ada@northwind.example.com")]);
    await database.query(
      "INSERT INTO people (id, email, name) VALUES ('drive_ada_0001', 'ada@northwind.example.com', 'Ada L')",
    );
    await sync.syncOnce();
    expect(await people()).toEqual([
      { email: "ada@northwind.example.com", name: "ada", active: true, role: "member", org_id: "person_ada_0001" },
    ]);
    org.log.push(person("person_ada_0001", "ada.lovelace@northwind.example.com"));
    await sync.syncOnce();
    const rows = (await database.query("SELECT id, email FROM people")).rows;
    expect(rows).toEqual([{ id: "drive_ada_0001", email: "ada.lovelace@northwind.example.com" }]);
  });

  it("never adds people outside the company's domains, and turns them off if the Drive knew them", async () => {
    const { database, sync, people } = await setup([
      person("person_out_0001", "mallory@elsewhere.example.org"),
      person("person_out_0002", "eve@elsewhere.example.org"),
    ]);
    await database.query("INSERT INTO people (id, email) VALUES ('drive_eve_00001', 'eve@elsewhere.example.org')");
    await sync.syncOnce();
    expect(await people()).toEqual([
      { email: "eve@elsewhere.example.org", name: null, active: false, role: "member", org_id: null },
    ]);
  });

  it("removes a group with its members and the access it gave, and records it", async () => {
    const { database, org, sync } = await setup([
      person("person_ada_0001", "ada@northwind.example.com"),
      { kind: "group", group: { id: "group_sales_01", name: "Sales" } },
      { kind: "member_added", groupId: "group_sales_01", personId: "person_ada_0001" },
    ]);
    await sync.syncOnce();
    const ada = (await database.query("SELECT id FROM people")).rows[0]?.id as string;
    await database.query(
      "INSERT INTO items (id, kind, title, owner_id) VALUES ('item_pricing_1', 'folder', 'Pricing', $1)",
      [ada],
    );
    await database.query(
      "INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by) VALUES ('item_pricing_1', 'group', 'group_sales_01', 'viewer', $1)",
      [ada],
    );
    org.log.push({ kind: "group_removed", groupId: "group_sales_01" });
    await sync.syncOnce();
    expect((await database.query("SELECT count(*)::int AS n FROM groups")).rows[0]).toEqual({ n: 0 });
    expect((await database.query("SELECT count(*)::int AS n FROM group_members")).rows[0]).toEqual({ n: 0 });
    expect((await database.query("SELECT count(*)::int AS n FROM grants")).rows[0]).toEqual({ n: 0 });
    const audit = (await database.query("SELECT action, details FROM audit_events WHERE action = 'group.removed'"))
      .rows;
    expect(audit).toEqual([{ action: "group.removed", details: { groupId: "group_sales_01", grants: 1 } }]);
    expect(await verifyAuditChain(database)).toMatchObject({ ok: true });
  });

  it("changes nothing when the organization service refuses, is down, or answers out of order", async () => {
    const wrongKey = await setup([person("person_ada_0001", "ada@northwind.example.com")], { key: randomBytes(32) });
    expect(await wrongKey.sync.syncOnce()).toEqual({ ok: false, reason: "refused" });
    expect(await wrongKey.people()).toEqual([]);
    expect(await wrongKey.cursor()).toBe(0);

    const database = await openTestDatabase();
    databases.push(database);
    const answer = (response: Response | null) =>
      new DirectorySync({
        sql: database,
        orgUrl,
        orgKey: deriveServiceKey(orgMaster, "drive"),
        allowedDomains: ["northwind.example.com"],
        fetch: (async () => {
          if (!response) throw new Error("connection refused");
          return response;
        }) as typeof fetch,
      });
    expect(await answer(null).syncOnce()).toEqual({ ok: false, reason: "unreachable" });
    expect(await answer(new Response("oops", { status: 502 })).syncOnce()).toEqual({
      ok: false,
      reason: "unreachable",
    });
    const backwards = Response.json({
      seq: 2,
      more: false,
      changes: [
        { seq: 2, ...person("person_ada_0001", "ada@northwind.example.com") },
        { seq: 1, ...person("person_bru_0002", "bruno@northwind.example.com") },
      ],
    });
    expect(await answer(backwards).syncOnce()).toEqual({ ok: false, reason: "invalid" });
    expect((await database.query("SELECT count(*)::int AS n FROM people")).rows[0]).toEqual({ n: 0 });
  });

  it("links each person to their manager, even when the manager arrives on a later page, and follows changes", async () => {
    const { database, org, sync } = await setup(
      [
        person("person_caio_003", "caio@northwind.example.com", { managerId: "person_iara_001" }),
        person("person_davi_004", "davi@northwind.example.com"),
        person("person_iara_001", "iara@northwind.example.com", { managerId: "person_davi_004" }),
      ],
      { pageSize: 1 },
    );
    const managers = async () =>
      (
        await database.query(
          `SELECT p.email, m.email AS manager FROM people p LEFT JOIN people m ON m.id = p.manager_id ORDER BY p.email`,
        )
      ).rows;
    expect(await sync.syncOnce()).toMatchObject({ ok: true, applied: 3 });
    expect(await managers()).toEqual([
      { email: "caio@northwind.example.com", manager: "iara@northwind.example.com" },
      { email: "davi@northwind.example.com", manager: null },
      { email: "iara@northwind.example.com", manager: "davi@northwind.example.com" },
    ]);

    org.log.push(person("person_caio_003", "caio@northwind.example.com", { managerId: "person_davi_004" }));
    org.log.push(person("person_iara_001", "iara@northwind.example.com", { managerId: null }));
    await sync.syncOnce();
    expect(await managers()).toEqual([
      { email: "caio@northwind.example.com", manager: "davi@northwind.example.com" },
      { email: "davi@northwind.example.com", manager: null },
      { email: "iara@northwind.example.com", manager: null },
    ]);
  });
});
