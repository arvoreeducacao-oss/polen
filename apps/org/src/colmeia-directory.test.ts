import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { domain, openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const key = randomBytes(24).toString("hex");
const path = "/org/internal/colmeia/directory";
const prefix = "Area: ";
const mail = (who: string) => `${who}@${domain}`;

async function setup() {
  const org = await openTestOrg({
    people: ["ada", "grace", "linus", "margaret"],
    colmeia: { directoryKey: key, groupPrefix: prefix },
  });
  orgs.push(org);
  return org;
}

async function push(org: TestOrg, people: unknown[], apiKey = key) {
  return org.request(path, {
    method: "PUT",
    headers: { "x-api-key": apiKey, "content-type": "application/json" },
    body: JSON.stringify({ people }),
  });
}

async function groupsOf(org: TestOrg, who: string): Promise<string[]> {
  const result = await org.database.query<{ name: string }>(
    `SELECT g.name FROM org_group_members m JOIN org_groups g ON g.id = m.group_id
     JOIN org_people p ON p.id = m.person_id WHERE p.email = $1 ORDER BY g.name`,
    [mail(who)],
  );
  return result.rows.map((row) => row.name);
}

async function managerOf(org: TestOrg, who: string): Promise<string | null> {
  const result = await org.database.query<{ email: string | null }>(
    `SELECT m.email FROM org_people p LEFT JOIN org_people m ON m.id = p.manager_id WHERE p.email = $1`,
    [mail(who)],
  );
  return result.rows[0]?.email ?? null;
}

describe("the Colmeia directory push", () => {
  it("answers 401 without the key or with a wrong one, and writes nothing", async () => {
    const org = await setup();
    await org.call("ada", "GET", "/me");
    expect((await push(org, [{ email: mail("ada"), area: "Sales", managerEmail: null }], "")).status).toBe(401);
    expect((await push(org, [{ email: mail("ada"), area: "Sales", managerEmail: null }], `${key}x`)).status).toBe(401);
    expect(await groupsOf(org, "ada")).toEqual([]);
  });

  it("answers 400 for a body that is not a list of people", async () => {
    const org = await setup();
    const answer = await org.request(path, {
      method: "PUT",
      headers: { "x-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({ people: [{ email: "x" }] }),
    });
    expect(answer.status).toBe(400);
  });

  it("puts people in their area group, sets managers and leaves hand-made groups alone", async () => {
    const org = await setup();
    for (const who of ["ada", "grace", "linus"]) await org.call(who, "GET", "/me");
    await org.database.query("INSERT INTO org_groups (id, name) VALUES ('manual', 'Model access')");
    await org.database.query(
      "INSERT INTO org_group_members (group_id, person_id) SELECT 'manual', id FROM org_people WHERE email = $1",
      [mail("grace")],
    );
    const answer = await push(org, [
      { email: mail("ada").toUpperCase(), area: "Sales", managerEmail: null },
      { email: mail("grace"), area: "Sales", managerEmail: mail("ada") },
      { email: mail("linus"), area: "Engineering", managerEmail: mail("grace") },
      { email: mail("nobody"), area: "Engineering", managerEmail: mail("ada") },
    ]);
    expect(answer.status).toBe(200);
    const body = (await answer.json()) as { applied: Record<string, number> };
    expect(body.applied).toMatchObject({ matched: 3, groupsCreated: 2, membersAdded: 3, managersChanged: 2 });
    expect(await groupsOf(org, "ada")).toEqual(["Area: Sales"]);
    expect(await groupsOf(org, "grace")).toEqual(["Area: Sales", "Model access"]);
    expect(await groupsOf(org, "linus")).toEqual(["Area: Engineering"]);
    expect(await managerOf(org, "grace")).toBe(mail("ada"));
    expect(await managerOf(org, "linus")).toBe(mail("grace"));
    const managed = await org.database.query<{ name: string }>(
      "SELECT name FROM org_groups WHERE managed_by = 'colmeia' ORDER BY name",
    );
    expect(managed.rows.map((row) => row.name)).toEqual(["Area: Engineering", "Area: Sales"]);
  });

  it("moves people between areas, drops people who left the list and removes empty areas", async () => {
    const org = await setup();
    for (const who of ["ada", "grace"]) await org.call(who, "GET", "/me");
    await push(org, [
      { email: mail("ada"), area: "Sales", managerEmail: null },
      { email: mail("grace"), area: "Support", managerEmail: mail("ada") },
    ]);
    const second = await push(org, [{ email: mail("ada"), area: "Marketing", managerEmail: null }]);
    expect(second.status).toBe(200);
    expect(await groupsOf(org, "ada")).toEqual(["Area: Marketing"]);
    expect(await groupsOf(org, "grace")).toEqual([]);
    expect(await managerOf(org, "grace")).toBe(mail("ada"));
    const managed = await org.database.query<{ name: string }>(
      "SELECT name FROM org_groups WHERE managed_by = 'colmeia'",
    );
    expect(managed.rows.map((row) => row.name)).toEqual(["Area: Marketing"]);
  });

  it("never takes over a hand-made group with the same name", async () => {
    const org = await setup();
    await org.call("ada", "GET", "/me");
    await org.database.query("INSERT INTO org_groups (id, name) VALUES ('manual', 'Area: Sales')");
    const answer = await push(org, [{ email: mail("ada"), area: "Sales", managerEmail: null }]);
    const body = (await answer.json()) as { applied: Record<string, number> };
    expect(body.applied.nameConflicts).toBe(1);
    expect(await groupsOf(org, "ada")).toEqual([]);
    const group = await org.database.query<{ managed_by: string | null }>(
      "SELECT managed_by FROM org_groups WHERE id = 'manual'",
    );
    expect(group.rows[0]?.managed_by).toBeNull();
  });

  it("skips a manager change that would make a loop", async () => {
    const org = await setup();
    for (const who of ["ada", "grace"]) await org.call(who, "GET", "/me");
    await push(org, [
      { email: mail("ada"), area: null, managerEmail: mail("grace") },
      { email: mail("grace"), area: null, managerEmail: mail("ada") },
    ]);
    expect(await managerOf(org, "ada")).toBe(mail("grace"));
    expect(await managerOf(org, "grace")).toBeNull();
  });

  it("writes the changes to the audit log as Colmeia", async () => {
    const org = await setup();
    for (const who of ["ada", "grace"]) await org.call(who, "GET", "/me");
    await push(org, [
      { email: mail("ada"), area: "Sales", managerEmail: null },
      { email: mail("grace"), area: "Sales", managerEmail: mail("ada") },
    ]);
    const events = await org.database.query<{ action: string }>(
      "SELECT action FROM org_audit_events WHERE actor_id IS NULL ORDER BY action",
    );
    expect(events.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(["group_created", "group_members_changed", "manager_changed"]),
    );
  });
});

describe("a person who signs in after a push", () => {
  it("is placed by the next push and nothing asks the directory on sign-in", async () => {
    const org = await setup();
    await org.call("ada", "GET", "/me");
    const people = [
      { email: mail("ada"), area: "Sales", managerEmail: null },
      { email: mail("grace"), area: "Support", managerEmail: mail("ada") },
    ];
    await push(org, people);
    expect((await org.call("grace", "GET", "/me")).status).toBe(200);
    expect(await groupsOf(org, "grace")).toEqual([]);
    await push(org, people);
    expect(await groupsOf(org, "grace")).toEqual(["Area: Support"]);
    expect(await managerOf(org, "grace")).toBe(mail("ada"));
    expect(await groupsOf(org, "ada")).toEqual(["Area: Sales"]);
  });
});

describe("a push that looks wrong", () => {
  const crowd = Array.from({ length: 60 }, (_, index) => `person${index}`);
  const listed = (count: number, area: string | null = "Sales", managerEmail: string | null = mail("person0")) =>
    crowd.map((who, index) => ({
      email: mail(who),
      area: index < count ? area : null,
      managerEmail: index === 0 ? null : managerEmail,
    }));

  async function crowded() {
    const org = await setup();
    for (const who of crowd) {
      await org.database.query("INSERT INTO org_people (id, email) VALUES ($1, $2)", [who, mail(who)]);
    }
    expect((await push(org, listed(60))).status).toBe(200);
    return org;
  }

  async function placed(org: TestOrg) {
    const result = await org.database.query<{ areas: number; managers: number }>(
      `SELECT (SELECT count(*)::int FROM org_group_members) AS areas,
        (SELECT count(*)::int FROM org_people WHERE manager_id IS NOT NULL) AS managers`,
    );
    return result.rows[0];
  }

  it("refuses an empty list", async () => {
    const org = await crowded();
    expect((await push(org, [])).status).toBe(400);
    expect(await placed(org)).toEqual({ areas: 60, managers: 59 });
  });

  it("refuses a list that would take the area from more than a fifth of the people, and changes nothing", async () => {
    const org = await crowded();
    const cut = await push(org, listed(60).slice(0, 47));
    expect(cut.status).toBe(409);
    expect(await cut.json()).toEqual({ error: "too_many_changes", areasLost: 13, areasMoved: 0, managersLost: 0 });
    const withoutAreas = await push(org, listed(0));
    expect(withoutAreas.status).toBe(409);
    expect(await placed(org)).toEqual({ areas: 60, managers: 59 });
  });

  it("refuses a list that would take the manager from too many people", async () => {
    const org = await crowded();
    const answer = await push(org, listed(60, "Sales", null));
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: "too_many_changes", areasLost: 0, areasMoved: 0, managersLost: 59 });
    expect(await placed(org)).toEqual({ areas: 60, managers: 59 });
  });

  it("accepts a fifth of the people leaving and disabled accounts leaving", async () => {
    const org = await crowded();
    expect((await push(org, listed(48))).status).toBe(200);
    expect(await placed(org)).toEqual({ areas: 48, managers: 59 });
    await org.database.query("UPDATE org_people SET active = false WHERE id <> 'person0'");
    expect((await push(org, listed(60).slice(0, 1))).status).toBe(200);
    expect(await placed(org)).toMatchObject({ areas: 1 });
  });

  it("refuses a list that would move more than half of the people to another area, and changes nothing", async () => {
    const org = await crowded();
    const moving = (count: number) =>
      listed(60).map((entry, index) => (index < count ? { ...entry, area: "Company" } : entry));
    const answer = await push(org, moving(31));
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: "too_many_changes", areasLost: 0, areasMoved: 31, managersLost: 0 });
    expect(await groupsOf(org, "person0")).toEqual(["Area: Sales"]);
    expect((await push(org, moving(30))).status).toBe(200);
    expect(await groupsOf(org, "person0")).toEqual(["Area: Company"]);
    expect(await groupsOf(org, "person59")).toEqual(["Area: Sales"]);
  });

  it("does not count people who stay because a hand-made group holds the name", async () => {
    const org = await crowded();
    await org.database.query("INSERT INTO org_groups (id, name) VALUES ('manual', 'Area: Company')");
    const answer = await push(org, listed(60, "Company"));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ applied: { nameConflicts: 60, membersAdded: 0, membersRemoved: 0 } });
    expect(await groupsOf(org, "person0")).toEqual(["Area: Sales"]);
  });
});
