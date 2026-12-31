import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { deriveOrgKey, deriveServiceKey } from "@polen/identity";
import { CompanyEventPage, CompanyPeoplePage, DirectoryPage, MyCompany } from "@polen/shared";
import { verifyOrgAudit } from "./audit.ts";
import { signIn } from "./directory.ts";
import { domain, openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

async function open(options: Parameters<typeof openTestOrg>[0]): Promise<TestOrg> {
  const org = await openTestOrg(options);
  orgs.push(org);
  return org;
}

async function personId(org: TestOrg, who: string): Promise<string> {
  const me = await org.call(who, "GET", "/me");
  return MyCompany.parse(me.json).person.id;
}

describe("what a person's engine gets", () => {
  it("knows the person from their computer, with the company's defaults and the next reset", async () => {
    const org = await open({
      people: ["iara", "davi"],
      fixedAdmins: ["davi"],
      now: () => Date.parse("2026-11-25T15:00:00Z"),
    });
    const iara = MyCompany.parse((await org.call("iara", "GET", "/me")).json);
    expect(iara.person).toMatchObject({ email: `iara@${domain}`, role: "member", groups: [] });
    expect(iara.company).toEqual({ name: "Northwind", timeZone: "UTC", domains: [domain] });
    expect(iara.policies.bring.ownApiKeys).toBe(false);
    expect(iara.limit).toMatchObject({ state: "ok", warnAtPercent: 80, resetsAt: "2026-12-01T00:00:00.000Z" });
    expect(MyCompany.parse((await org.call("davi", "GET", "/me")).json).person.role).toBe("admin");

    const again = MyCompany.parse((await org.call("iara", "GET", "/me")).json);
    expect(again.version).toBe(iara.version);
    const group = await org.call("davi", "POST", "/admin/groups", { name: "Product" });
    await org.call("davi", "POST", `/admin/groups/${String(group.json.id)}/members`, {
      add: [iara.person.id],
      remove: [],
    });
    const later = MyCompany.parse((await org.call("iara", "GET", "/me")).json);
    expect(later.person.groups).toEqual([{ id: group.json.id, name: "Product" }]);
    expect(later.version).not.toBe(iara.version);
  });

  it("keeps a role an admin just gave, when the person's next call brings a new name", async () => {
    const org = await open({ people: ["ana", "davi"], fixedAdmins: ["davi"] });
    const ana = await personId(org, "ana");
    await org.call("davi", "PATCH", `/admin/people/${ana}`, { role: "admin" });
    const person = await signIn(org.database, { sub: "sub-ana", email: `ana@${domain}`, name: "Ana Lima" }, false);
    expect(person).toMatchObject({ role: "admin", name: "Ana Lima", sub: "sub-ana" });
  });

  it("keeps the photo of each sign-in, changes or clears it, and keeps it when the gateway says nothing", async () => {
    const org = await open({ people: ["ana"] });
    const photo = "https://lh3.googleusercontent.com/a/ana-photo=s96-c";
    const ana = { sub: "sub-ana", email: `ana@${domain}`, name: "Ana Lima" };
    expect(await signIn(org.database, { ...ana, picture: photo }, false)).toMatchObject({ picture: photo });
    expect(await signIn(org.database, ana, false)).toMatchObject({ picture: photo });
    expect((await org.call("ana", "GET", "/me")).status).toBe(200);
    expect(await signIn(org.database, ana, false)).toMatchObject({ picture: photo });
    expect(await signIn(org.database, { ...ana, picture: `${photo}-new` }, false)).toMatchObject({
      picture: `${photo}-new`,
    });
    expect(await signIn(org.database, { ...ana, picture: null }, false)).toMatchObject({ picture: null });
  });

  it("refuses people outside the company's domains and people who were removed", async () => {
    const org = await open({ people: ["iara"], outsiders: ["mallory"] });
    expect((await org.call("mallory", "GET", "/me")).status).toBe(403);
    const id = await personId(org, "iara");
    await org.database.query("UPDATE org_people SET active = false WHERE id = $1", [id]);
    expect((await org.call("iara", "GET", "/me")).status).toBe(403);
  });
});

describe("people and roles", () => {
  it("lets only admins in, and lists people with their groups, filters and pages", async () => {
    const org = await open({ people: ["ana", "bia", "caio", "davi"], fixedAdmins: ["davi"] });
    for (const who of ["ana", "bia", "caio"]) await personId(org, who);
    expect((await org.call("ana", "GET", "/admin/people")).status).toBe(403);

    const all = CompanyPeoplePage.parse((await org.call("davi", "GET", "/admin/people")).json);
    expect(all.total).toBe(4);
    expect(all.people.find((person) => person.email === `davi@${domain}`)).toMatchObject({
      role: "admin",
      fixedAdmin: true,
      access: "active",
    });

    const first = CompanyPeoplePage.parse((await org.call("davi", "GET", "/admin/people?limit=2")).json);
    expect(first.people.map((person) => person.email)).toEqual([`ana@${domain}`, `bia@${domain}`]);
    const second = CompanyPeoplePage.parse(
      (await org.call("davi", "GET", `/admin/people?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? "")}`))
        .json,
    );
    expect(second.people.map((person) => person.email)).toEqual([`caio@${domain}`, `davi@${domain}`]);
    expect(second.nextCursor).toBeNull();

    const admins = CompanyPeoplePage.parse((await org.call("davi", "GET", "/admin/people?role=admin")).json);
    expect(admins.people.map((person) => person.email)).toEqual([`davi@${domain}`]);
    const found = CompanyPeoplePage.parse((await org.call("davi", "GET", "/admin/people?query=bi")).json);
    expect(found.people.map((person) => person.email)).toEqual([`bia@${domain}`]);
    const wild = CompanyPeoplePage.parse((await org.call("davi", "GET", "/admin/people?query=%25")).json);
    expect(wild.people).toEqual([]);
  });

  it("changes roles, but never demotes a fixed admin", async () => {
    const org = await open({ people: ["ana", "joana", "davi"], fixedAdmins: ["davi"] });
    await personId(org, "joana");
    const ana = await personId(org, "ana");
    const davi = await personId(org, "davi");
    const promoted = await org.call("davi", "PATCH", `/admin/people/${ana}`, { role: "admin" });
    expect(promoted.json).toMatchObject({ id: ana, email: `ana@${domain}`, role: "admin", fixedAdmin: false });
    expect((await org.call("ana", "GET", "/admin/people")).status).toBe(200);
    expect((await org.call("ana", "PATCH", `/admin/people/${davi}`, { role: "member" })).json).toEqual({
      error: "fixed_admin",
    });
    expect((await org.call("davi", "PATCH", `/admin/people/${ana}`, { role: "member" })).status).toBe(200);
    expect((await org.call("ana", "GET", "/admin/people")).status).toBe(403);
  });

  it("never leaves the company without an admin", async () => {
    const lone = await open({ people: ["eva"] });
    const eva = await personId(lone, "eva");
    await lone.database.query("UPDATE org_people SET role = 'admin' WHERE id = $1", [eva]);
    const refused = await lone.call("eva", "PATCH", `/admin/people/${eva}`, { role: "member" });
    expect(refused).toEqual({ status: 409, json: { error: "last_admin" } });
    expect((await lone.call("eva", "PATCH", "/admin/people/not-an-id!", { role: "member" })).status).toBe(404);
  });
});

describe("groups", () => {
  it("creates, renames, fills and removes groups, and logs each change", async () => {
    const org = await open({ people: ["ana", "bia", "davi"], fixedAdmins: ["davi"] });
    const ana = await personId(org, "ana");
    const bia = await personId(org, "bia");
    const created = await org.call("davi", "POST", "/admin/groups", { name: "Engineering" });
    expect(created.status).toBe(201);
    const groupId = String(created.json.id);
    expect((await org.call("davi", "POST", "/admin/groups", { name: "engineering" })).json).toEqual({
      error: "name_taken",
    });
    expect((await org.call("davi", "PATCH", `/admin/groups/${groupId}`, { name: "Eng" })).json).toMatchObject({
      name: "Eng",
    });
    expect(
      (await org.call("davi", "POST", `/admin/groups/${groupId}/members`, { add: [ana, bia], remove: [] })).json,
    ).toEqual({ members: 2 });
    expect(
      (await org.call("davi", "POST", `/admin/groups/${groupId}/members`, { add: ["nobody-at-all"], remove: [] }))
        .status,
    ).toBe(404);
    expect(
      (await org.call("davi", "POST", `/admin/groups/${groupId}/members`, { add: [], remove: [bia] })).json,
    ).toEqual({ members: 1 });
    const members = await org.call("davi", "GET", `/admin/groups/${groupId}/members`);
    expect(members.json).toEqual({ people: [{ id: ana, name: null, email: `ana@${domain}` }] });
    expect((await org.call("davi", "GET", "/admin/groups")).json).toEqual({
      groups: [{ id: groupId, name: "Eng", members: 1, monthSpendMicros: 0 }],
    });
    expect((await org.call("davi", "DELETE", `/admin/groups/${groupId}`)).status).toBe(204);
    expect((await org.call("davi", "GET", `/admin/groups/${groupId}/members`)).status).toBe(404);

    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events")).json);
    expect(events.events.map((event) => event.action)).toEqual([
      "group_removed",
      "group_members_changed",
      "group_members_changed",
      "group_renamed",
      "group_created",
    ]);
    expect(events.events[0]).toMatchObject({
      category: "settings",
      actor: { kind: "person", name: `davi@${domain}` },
      object: { kind: "group", id: groupId, label: "Eng" },
      from: { kind: "computer" },
    });
    expect(await verifyOrgAudit(org.database)).toEqual({ ok: true, events: 5 });
  });

  it("files role changes under access, and filters and pages the log", async () => {
    const org = await open({ people: ["ana", "davi"], fixedAdmins: ["davi"] });
    const ana = await personId(org, "ana");
    await org.call("davi", "POST", "/admin/groups", { name: "Sales" });
    await org.call("davi", "PATCH", `/admin/people/${ana}`, { role: "admin" });
    const access = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?category=access")).json);
    expect(access.events).toHaveLength(1);
    expect(access.events[0]).toMatchObject({ action: "role_changed", detail: { from: "member", to: "admin" } });
    const page = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=1")).json);
    expect(page.events).toHaveLength(1);
    const rest = CompanyEventPage.parse(
      (await org.call("davi", "GET", `/admin/audit/events?limit=1&cursor=${page.nextCursor ?? ""}`)).json,
    );
    expect(rest.events[0]?.action).toBe("group_created");
    expect(rest.nextCursor).toBeNull();
  });
});

describe("the company", () => {
  it("lets an admin rename it and set its time zone, which moves the monthly reset", async () => {
    const org = await open({ people: ["davi"], fixedAdmins: ["davi"], now: () => Date.parse("2026-11-25T15:00:00Z") });
    expect((await org.call("davi", "PATCH", "/admin/company", { timeZone: "Mars/Olympus" })).status).toBe(400);
    const changed = await org.call("davi", "PATCH", "/admin/company", {
      name: "Northwind Labs",
      timeZone: "America/Sao_Paulo",
    });
    expect(changed.json).toEqual({ name: "Northwind Labs", timeZone: "America/Sao_Paulo", domains: [domain] });
    const me = MyCompany.parse((await org.call("davi", "GET", "/me")).json);
    expect(me.limit.resetsAt).toBe("2026-12-01T03:00:00.000Z");
  });
});

describe("the directory feed for the Drive", () => {
  it("answers only the Drive's key from this service's master, in order, a page at a time", async () => {
    const org = await open({ people: ["ana", "davi"], fixedAdmins: ["davi"] });
    const ana = await personId(org, "ana");
    const group = await org.call("davi", "POST", "/admin/groups", { name: "CS" });
    const groupId = String(group.json.id);
    await org.call("davi", "POST", `/admin/groups/${groupId}/members`, { add: [ana], remove: [] });
    await org.call("davi", "DELETE", `/admin/groups/${groupId}`);

    expect((await org.feed("?after=0", deriveServiceKey(randomBytes(32), "drive"))).status).toBe(401);
    expect((await org.feed("?after=0", deriveOrgKey(org.master, "moss-ana"))).status).toBe(401);
    expect((await org.feed("?after=-1")).status).toBe(400);

    const full = DirectoryPage.parse((await org.feed("?after=0")).json);
    expect(full.more).toBe(false);
    expect(full.changes.map((change) => change.kind)).toEqual([
      "person",
      "person",
      "group",
      "member_added",
      "member_removed",
      "group_removed",
    ]);
    expect(full.changes[0]).toMatchObject({
      kind: "person",
      person: { email: `ana@${domain}`, role: "member", active: true },
    });
    expect(full.changes.map((change) => change.seq)).toEqual(
      [...full.changes.map((change) => change.seq)].sort((a, b) => a - b),
    );

    const first = DirectoryPage.parse((await org.feed("?after=0&limit=4")).json);
    expect(first).toMatchObject({ more: true, seq: full.changes[3]?.seq });
    const second = DirectoryPage.parse((await org.feed(`?after=${first.seq}&limit=4`)).json);
    expect(second.more).toBe(false);
    expect(second.changes.map((change) => change.kind)).toEqual(["member_removed", "group_removed"]);
    const nothing = DirectoryPage.parse((await org.feed(`?after=${second.seq}`)).json);
    expect(nothing).toEqual({ seq: second.seq, more: false, changes: [] });
  });

  it("sends each change of a person's photo, and no change when the photo is the same", async () => {
    const org = await open({ people: ["ana"] });
    const photo = "https://lh3.googleusercontent.com/a/ana-photo=s96-c";
    const ana = { sub: "sub-ana", email: `ana@${domain}`, name: "Ana Lima" };
    await signIn(org.database, ana, false);
    await signIn(org.database, { ...ana, picture: photo }, false);
    await signIn(org.database, { ...ana, picture: photo }, false);
    await signIn(org.database, { ...ana, picture: null }, false);
    const feed = DirectoryPage.parse((await org.feed("?after=0")).json);
    expect(feed.changes.map((change) => (change.kind === "person" ? change.person.picture : "other"))).toEqual([
      null,
      photo,
      null,
    ]);
  });

  it("sends a role change as the whole person again", async () => {
    const org = await open({ people: ["ana", "davi"], fixedAdmins: ["davi"] });
    const ana = await personId(org, "ana");
    await personId(org, "davi");
    const before = DirectoryPage.parse((await org.feed("?after=0")).json);
    await org.call("davi", "PATCH", `/admin/people/${ana}`, { role: "admin" });
    const after = DirectoryPage.parse((await org.feed(`?after=${before.seq}`)).json);
    expect(after.changes).toEqual([
      expect.objectContaining({ kind: "person", person: expect.objectContaining({ id: ana, role: "admin" }) }),
    ]);
  });
});
