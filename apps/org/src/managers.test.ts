import { afterEach, describe, expect, it } from "vitest";
import { CompanyEventPage, CompanyPersonRow, DirectoryPage, MyCompany } from "@polen/shared";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

async function setup() {
  const org = await openTestOrg({ people: ["iara", "caio", "lia", "davi"], fixedAdmins: ["davi"] });
  orgs.push(org);
  const id = async (who: string) => MyCompany.parse((await org.call(who, "GET", "/me")).json).person.id;
  const people = { iara: await id("iara"), caio: await id("caio"), lia: await id("lia"), davi: await id("davi") };
  const setManager = (personId: string, managerId: string | null) =>
    org.call("davi", "PATCH", `/admin/people/${personId}`, { managerId });
  return { org, people, setManager };
}

describe("each person's manager", () => {
  it("is set by an admin, shown with the person, sent in the directory feed, and logged", async () => {
    const { org, people, setManager } = await setup();
    const changed = await setManager(people.caio, people.iara);
    expect(changed.status).toBe(200);
    expect(CompanyPersonRow.parse(changed.json).manager).toEqual({
      id: people.iara,
      name: "iara@northwind.example.com",
    });

    const feed = DirectoryPage.parse((await org.feed("?after=0&limit=1000")).json);
    const last = feed.changes.filter((change) => change.kind === "person").at(-1);
    expect(last).toMatchObject({ kind: "person", person: { id: people.caio, managerId: people.iara } });

    const events = CompanyEventPage.parse(
      (await org.call("davi", "GET", "/admin/audit/events?category=settings")).json,
    );
    expect(events.events[0]).toMatchObject({
      action: "manager_changed",
      object: { kind: "person", id: people.caio },
      detail: { from: "none", to: people.iara },
    });

    const cleared = await setManager(people.caio, null);
    expect(CompanyPersonRow.parse(cleared.json).manager).toBeNull();
  });

  it("refuses the person as their own manager, a loop, someone unknown, and a member asking", async () => {
    const { org, people, setManager } = await setup();
    expect((await setManager(people.caio, people.caio)).status).toBe(400);
    expect((await setManager(people.caio, people.iara)).status).toBe(200);
    expect((await setManager(people.iara, people.lia)).status).toBe(200);
    expect((await setManager(people.lia, people.caio)).status).toBe(400);
    expect((await setManager(people.caio, "nobody-0000001")).status).toBe(400);
    expect((await setManager("nobody-0000001", people.iara)).status).toBe(404);
    expect((await org.call("iara", "PATCH", `/admin/people/${people.caio}`, { managerId: null })).status).toBe(403);
    expect((await org.call("davi", "PATCH", `/admin/people/${people.caio}`, {})).status).toBe(400);
  });

  it("changes the role and the manager in one request", async () => {
    const { org, people } = await setup();
    const both = await org.call("davi", "PATCH", `/admin/people/${people.lia}`, {
      role: "admin",
      managerId: people.davi,
    });
    expect(CompanyPersonRow.parse(both.json)).toMatchObject({ role: "admin", manager: { id: people.davi } });
  });
});
