import { afterEach, describe, expect, it } from "vitest";
import { CompanyEventPage, CompanyPersonRow, DirectoryPage, MyCompany } from "@polen/shared";
import { DeviceInventoryUnavailable, type DeviceInventory, type GatewayPerson } from "./devices.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

class RecordingGateway implements DeviceInventory {
  calls: { person: GatewayPerson; blocked: boolean }[] = [];
  down = false;
  async list() {
    return [];
  }
  async remove() {
    return "not_found" as const;
  }
  async setAccess(person: GatewayPerson, blocked: boolean): Promise<void> {
    if (this.down) throw new DeviceInventoryUnavailable();
    this.calls.push({ person, blocked });
  }
}

async function setup() {
  const gateway = new RecordingGateway();
  const org = await openTestOrg({ people: ["iara", "caio", "davi"], fixedAdmins: ["davi"], devices: gateway });
  orgs.push(org);
  for (const who of ["iara", "caio", "davi"]) MyCompany.parse((await org.call(who, "GET", "/me")).json);
  await org.database.query("UPDATE org_people SET sub = 'sub-' || split_part(email, '@', 1) WHERE email <> $1", [
    "iara@northwind.example.com",
  ]);
  const idOf = async (who: string) =>
    (
      await org.database.query<{ id: string }>("SELECT id FROM org_people WHERE email = $1", [
        `${who}@northwind.example.com`,
      ])
    ).rows[0]?.id ?? "";
  const setAccess = (who: string, id: string, access: string) =>
    org.call(who, "PUT", `/admin/people/${id}/access`, { access });
  return { org, gateway, idOf, setAccess };
}

describe("removing a person's access", () => {
  it("ends their sessions through the gateway, keeps them out, logs it and lets them back in", async () => {
    const { org, gateway, idOf, setAccess } = await setup();
    const caio = await idOf("caio");
    expect((await setAccess("caio", caio, "removed")).status).toBe(403);

    const removed = await setAccess("davi", caio, "removed");
    expect(removed.status).toBe(200);
    expect(CompanyPersonRow.parse(removed.json)).toMatchObject({ id: caio, access: "removed" });
    expect(gateway.calls).toEqual([
      { person: { sub: "sub-caio", email: "caio@northwind.example.com" }, blocked: true },
    ]);
    expect((await org.call("caio", "GET", "/me")).status).toBe(403);

    const feed = DirectoryPage.parse((await org.feed("?after=0")).json);
    expect(feed.changes.at(-1)).toMatchObject({ kind: "person", person: { id: caio, active: false } });

    expect((await setAccess("davi", caio, "removed")).status).toBe(200);
    expect(gateway.calls).toHaveLength(1);

    const restored = await setAccess("davi", caio, "active");
    expect(CompanyPersonRow.parse(restored.json).access).toBe("active");
    expect(gateway.calls.at(-1)).toEqual({
      person: { sub: "sub-caio", email: "caio@northwind.example.com" },
      blocked: false,
    });
    expect((await org.call("caio", "GET", "/me")).status).toBe(200);

    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events")).json);
    expect(events.events.slice(0, 2).map((event) => [event.action, event.category, event.object.id])).toEqual([
      ["access_restored", "access", caio],
      ["access_removed", "access", caio],
    ]);
  });

  it("never removes a fixed admin, the last admin or the admin doing it", async () => {
    const { org, idOf, setAccess } = await setup();
    const davi = await idOf("davi");
    const iara = await idOf("iara");
    expect((await setAccess("davi", davi, "removed")).json).toMatchObject({ error: "own_access" });
    expect((await org.call("davi", "PATCH", `/admin/people/${iara}`, { role: "admin" })).status).toBe(200);
    expect((await setAccess("iara", davi, "removed")).json).toMatchObject({ error: "fixed_admin" });
    expect((await setAccess("davi", iara, "removed")).status).toBe(200);
    expect((await setAccess("davi", davi, "removed")).status).toBe(409);
    expect((await setAccess("davi", "person_missing", "removed")).status).toBe(404);
    expect((await setAccess("davi", iara, "gone")).status).toBe(400);
  });

  it("changes nothing when the gateway cannot end the sessions, and skips it for someone who never signed in there", async () => {
    const { org, gateway, idOf, setAccess } = await setup();
    const caio = await idOf("caio");
    gateway.down = true;
    expect((await setAccess("davi", caio, "removed")).status).toBe(503);
    expect((await org.call("caio", "GET", "/me")).status).toBe(200);
    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events")).json);
    expect(events.events.map((event) => event.action)).not.toContain("access_removed");

    gateway.down = false;
    const iara = await idOf("iara");
    expect((await setAccess("davi", iara, "removed")).status).toBe(200);
    expect(gateway.calls).toEqual([]);
    expect((await org.call("iara", "GET", "/me")).status).toBe(403);
  });
});

describe("company features", () => {
  it("lists the features turned on for the person and none for anyone else", async () => {
    const org = await openTestOrg({
      people: ["iara", "caio"],
      featureFlags: {
        enabledFor: async ({ email }) => (email === "iara@northwind.example.com" ? ["agent-voice"] : []),
      },
      agentVoice: { apiKey: "test-key", mint: async () => "auth_tokens/test" },
    });
    orgs.push(org);

    const iara = MyCompany.parse((await org.call("iara", "GET", "/me")).json);
    const caio = MyCompany.parse((await org.call("caio", "GET", "/me")).json);

    expect(iara.features).toEqual(["agent-voice"]);
    expect(caio.features).toBeUndefined();
  });
});
