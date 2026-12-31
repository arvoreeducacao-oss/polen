import { afterEach, describe, expect, it } from "vitest";
import {
  AskedCompanyConnector,
  CompanyConnector,
  CompanyConnectorRequests,
  CompanyConnectors,
  CompanyEventPage,
  CompanyPoliciesView,
  CompanySkill,
  MyCompany,
  companyAllowsBrowser,
  defaultCompanyPolicies,
} from "@polen/shared";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

async function setup() {
  const org = await openTestOrg({ people: ["iara", "caio", "davi"], fixedAdmins: ["davi"] });
  orgs.push(org);
  const me = async (who: string) => MyCompany.parse((await org.call(who, "GET", "/me")).json);
  await me("iara");
  const caio = (await me("caio")).person.id;
  await me("davi");
  const group = (await org.call("davi", "POST", "/admin/groups", { name: "Sales" })).json as { id: string };
  await org.call("davi", "POST", `/admin/groups/${group.id}/members`, { add: [caio], remove: [] });
  return { org, me, salesId: group.id };
}

async function lastEvent(org: TestOrg) {
  const page = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?category=settings")).json);
  return page.events[0];
}

describe("the company policies", () => {
  it("start at the defaults, change as a whole, and refuse an old version with the current one", async () => {
    const { org, me } = await setup();
    expect((await org.call("iara", "GET", "/admin/policies")).status).toBe(403);
    const first = CompanyPoliciesView.parse((await org.call("davi", "GET", "/admin/policies")).json);
    expect(first).toEqual({ version: "0", people: 3, policies: defaultCompanyPolicies });

    const stricter = {
      ...defaultCompanyPolicies,
      privacy: { ...defaultCompanyPolicies.privacy, incognito: false, chatRetentionDays: 90 },
      alwaysAsk: { ...defaultCompanyPolicies.alwaysAsk, runCommands: true },
    };
    const saved = await org.call("davi", "PUT", "/admin/policies", { version: "0", policies: stricter });
    expect(saved.status).toBe(200);
    expect(CompanyPoliciesView.parse(saved.json)).toEqual({ version: "1", people: 3, policies: stricter });
    expect(await lastEvent(org)).toMatchObject({ action: "policies_changed", detail: { areas: "privacy,alwaysAsk" } });
    expect((await me("iara")).policies).toEqual(stricter);

    const stale = await org.call("davi", "PUT", "/admin/policies", {
      version: "0",
      policies: defaultCompanyPolicies,
    });
    expect(stale.status).toBe(409);
    expect(stale.json).toEqual({ error: "conflict", current: { version: "1", people: 3, policies: stricter } });
    expect(
      (
        await org.call("davi", "PUT", "/admin/policies", {
          version: "1",
          policies: { ...stricter, privacy: { ...stricter.privacy, chatRetentionDays: 0 } },
        })
      ).status,
    ).toBe(400);
  });
});

describe("the offline chats policy", () => {
  it("reads as on for policies saved before it existed, and reaches each person when turned off", async () => {
    const { org, me } = await setup();
    const { offlineChats, ...olderPrivacy } = defaultCompanyPolicies.privacy;
    expect(offlineChats).toBe(true);
    await org.database.query("INSERT INTO org_policies (id, version, body) VALUES (1, 4, $1)", [
      JSON.stringify({ ...defaultCompanyPolicies, privacy: olderPrivacy }),
    ]);
    const stored = CompanyPoliciesView.parse((await org.call("davi", "GET", "/admin/policies")).json);
    expect(stored.policies.privacy.offlineChats).toBe(true);
    const off = { ...stored.policies, privacy: { ...stored.policies.privacy, offlineChats: false } };
    expect((await org.call("davi", "PUT", "/admin/policies", { version: "4", policies: off })).status).toBe(200);
    expect((await me("iara")).policies.privacy.offlineChats).toBe(false);
  });
});

describe("the browser for the AI policy", () => {
  it("is on unless the company turns it off, and is stored only while it is off", async () => {
    const { org, me } = await setup();
    expect(companyAllowsBrowser((await me("iara")).policies)).toBe(true);
    const off = { ...defaultCompanyPolicies, code: { ...defaultCompanyPolicies.code, browser: false } };
    expect((await org.call("davi", "PUT", "/admin/policies", { version: "0", policies: off })).status).toBe(200);
    expect((await me("iara")).policies.code.browser).toBe(false);
    expect(await lastEvent(org)).toMatchObject({ action: "policies_changed", detail: { areas: "code" } });

    const on = { ...defaultCompanyPolicies, code: { ...defaultCompanyPolicies.code, browser: true } };
    expect((await org.call("davi", "PUT", "/admin/policies", { version: "1", policies: on })).status).toBe(200);
    const stored = await org.database.query<{ body: unknown }>("SELECT body FROM org_policies WHERE id = 1");
    expect(JSON.stringify(stored.rows[0]?.body)).not.toContain("browser");
    expect(companyAllowsBrowser((await me("iara")).policies)).toBe(true);
  });
});

describe("the company connectors", () => {
  it("list the engine's catalog for everyone with ask, and each person sees the ones meant for them", async () => {
    const { org, me, salesId } = await setup();
    const view = CompanyConnectors.parse((await org.call("davi", "GET", "/admin/connectors")).json);
    expect(view.custom).toBe("blocked");
    expect(view.ownSkills).toBe(true);
    expect(view.connectors.find((item) => item.id === "github")).toMatchObject({
      name: "GitHub",
      audience: { everyone: true },
      writes: "ask",
      readOnly: false,
    });
    expect(view.connectors.map((item) => item.id)).not.toContain("google-drive");

    const changed = await org.call("davi", "PATCH", "/admin/connectors/github", {
      audience: { everyone: false, groupIds: [salesId] },
      writes: "never",
    });
    expect(changed.json).toMatchObject({ id: "github", audience: { everyone: false, groupIds: [salesId] } });
    expect(await lastEvent(org)).toMatchObject({
      action: "connectors_changed",
      object: { kind: "connector", id: "github", label: "GitHub" },
      detail: { audience: "1 groups", writes: "never" },
    });
    expect((await me("caio")).connectors.allowed).toContainEqual({ id: "github", writes: "never" });
    expect((await me("iara")).connectors.allowed.map((item) => item.id)).not.toContain("github");

    expect((await org.call("davi", "PATCH", "/admin/connectors/unknown-tool", { writes: "never" })).status).toBe(404);
    expect(
      (await org.call("davi", "PATCH", "/admin/connectors/github", { audience: { everyone: false, groupIds: ["x"] } }))
        .status,
    ).toBe(400);
    expect((await org.call("iara", "PATCH", "/admin/connectors/github", { writes: "allowed" })).status).toBe(403);
  });

  it("take an address an admin adds once, log it, reach everyone with ask, and let it go again", async () => {
    const { org, me } = await setup();
    const url = "https://crm.northwind.example/mcp";
    const added = await org.call("davi", "POST", "/admin/connectors", { name: "Northwind CRM", url });
    expect(added.status).toBe(201);
    const connector = CompanyConnector.parse(added.json);
    expect(connector).toMatchObject({ name: "Northwind CRM", url, audience: { everyone: true }, writes: "ask" });
    expect(await lastEvent(org)).toMatchObject({
      action: "connectors_changed",
      object: { kind: "connector", id: connector.id, label: "Northwind CRM" },
      detail: { added: url, audience: "everyone", writes: "ask" },
    });
    expect((await me("iara")).connectors.allowed).toContainEqual({ id: connector.id, writes: "ask", url });

    expect((await org.call("davi", "POST", "/admin/connectors", { name: "Again", url })).status).toBe(200);
    const view = CompanyConnectors.parse((await org.call("davi", "GET", "/admin/connectors")).json);
    expect(view.connectors.filter((item) => item.url === url)).toHaveLength(1);
    expect(
      (await org.call("iara", "POST", "/admin/connectors", { name: "Mine", url: "https://tools.northwind.example" }))
        .status,
    ).toBe(403);
    expect(
      (await org.call("davi", "POST", "/admin/connectors", { name: "Bad", url: "ftp://files.example" })).status,
    ).toBe(400);

    expect((await org.call("davi", "DELETE", "/admin/connectors/github")).status).toBe(404);
    expect((await org.call("davi", "DELETE", `/admin/connectors/${connector.id}`)).status).toBe(200);
    expect(await lastEvent(org)).toMatchObject({ detail: { removed: url } });
    expect((await me("iara")).connectors.allowed.map((item) => item.id)).not.toContain(connector.id);
  });

  it("turns off custom connectors and own skills for the whole company", async () => {
    const { org, me } = await setup();
    const saved = await org.call("davi", "PUT", "/admin/connectors/settings", { custom: "blocked", ownSkills: false });
    expect(CompanyConnectors.parse(saved.json)).toMatchObject({ custom: "blocked", ownSkills: false });
    const mine = await me("iara");
    expect(mine.connectors.custom).toBe("blocked");
    expect(mine.ownSkills).toBe(false);
    expect(await lastEvent(org)).toMatchObject({
      action: "connectors_changed",
      detail: { custom: "blocked", ownSkills: false },
    });
  });
});

describe("asking for a connector", () => {
  it("lets a person ask once, shows the admins who asked, and allows the address for everyone who asked", async () => {
    const { org, me } = await setup();
    const url = "https://crm.northwind.example/mcp";
    const ask = (who: string) => org.call(who, "POST", "/me/connector-requests", { name: "Northwind CRM", url });
    const first = await ask("iara");
    expect(first.status).toBe(201);
    const asked = AskedCompanyConnector.parse(first.json);
    expect((await ask("iara")).json).toEqual(asked);
    expect((await ask("caio")).status).toBe(201);

    expect((await org.call("iara", "GET", "/admin/connector-requests")).status).toBe(403);
    const list = CompanyConnectorRequests.parse((await org.call("davi", "GET", "/admin/connector-requests")).json);
    expect(list.requests.map((request) => request.person.email).sort()).toEqual([
      "caio@northwind.example.com",
      "iara@northwind.example.com",
    ]);
    expect(list.requests[0]).toMatchObject({ name: "Northwind CRM", url });

    expect((await org.call("iara", "POST", `/admin/connector-requests/${asked.id}/approve`)).status).toBe(403);
    const approved = await org.call("davi", "POST", `/admin/connector-requests/${asked.id}/approve`);
    expect(CompanyConnector.parse(approved.json)).toMatchObject({ url, audience: { everyone: true }, writes: "ask" });
    expect(await lastEvent(org)).toMatchObject({
      action: "connectors_changed",
      detail: { added: url, requestedBy: "iara@northwind.example.com" },
    });
    expect((await me("caio")).connectors.allowed.some((item) => item.url === url)).toBe(true);
    expect(CompanyConnectorRequests.parse((await org.call("davi", "GET", "/admin/connector-requests")).json)).toEqual({
      requests: [],
    });
    expect((await org.call("davi", "POST", `/admin/connector-requests/${asked.id}/approve`)).status).toBe(404);
    expect((await ask("iara")).status).toBe(409);
  });

  it("closes a declined request in the audit log, and refuses an address that is not http", async () => {
    const { org } = await setup();
    const asked = AskedCompanyConnector.parse(
      (
        await org.call("iara", "POST", "/me/connector-requests", {
          name: "Pricing tools",
          url: "https://tools.northwind.example/mcp",
        })
      ).json,
    );
    expect((await org.call("davi", "POST", `/admin/connector-requests/${asked.id}/decline`)).status).toBe(200);
    expect(await lastEvent(org)).toMatchObject({
      action: "connectors_changed",
      object: { kind: "connector_request", label: "Pricing tools" },
      detail: { declined: "https://tools.northwind.example/mcp", requestedBy: "iara@northwind.example.com" },
    });
    expect(
      CompanyConnectorRequests.parse((await org.call("davi", "GET", "/admin/connector-requests")).json).requests,
    ).toEqual([]);
    expect(
      (
        await org.call("iara", "POST", "/me/connector-requests", {
          name: "Files",
          url: "ftp://files.northwind.example",
        })
      ).status,
    ).toBe(400);
  });
});

describe("the company skills", () => {
  const writing = {
    name: "Northwind writing style",
    description: "Plain words and short sentences",
    body: "# Writing\n\nUse plain words.",
    mode: "always",
    audience: { everyone: true },
  };

  it("are published, changed and removed by admins, and logged each time", async () => {
    const { org } = await setup();
    expect((await org.call("iara", "POST", "/admin/skills", writing)).status).toBe(403);
    const created = await org.call("davi", "POST", "/admin/skills", writing);
    expect(created.status).toBe(201);
    const skill = CompanySkill.parse(created.json);
    expect(skill).toMatchObject({
      name: writing.name,
      mode: "always",
      publishedBy: { name: "davi@northwind.example.com" },
    });
    expect(created.json).not.toHaveProperty("body");
    expect(await lastEvent(org)).toMatchObject({ action: "skill_published", object: { id: skill.id } });

    const changed = await org.call("davi", "PATCH", `/admin/skills/${skill.id}`, { mode: "optional" });
    expect(changed.json).toMatchObject({ id: skill.id, name: writing.name, mode: "optional", version: 2, files: [] });
    expect(await lastEvent(org)).toMatchObject({ action: "skill_changed", detail: { fields: "mode" } });

    const list = (await org.call("davi", "GET", "/admin/skills")).json as { skills: unknown[] };
    expect(list.skills).toHaveLength(1);

    expect((await org.call("davi", "DELETE", `/admin/skills/${skill.id}`)).status).toBe(204);
    expect(await lastEvent(org)).toMatchObject({ action: "skill_removed", object: { label: writing.name } });
    expect((await org.call("davi", "DELETE", `/admin/skills/${skill.id}`)).status).toBe(404);
    expect((await org.call("davi", "PATCH", "/admin/skills/missing-skill-1", { mode: "always" })).status).toBe(404);
  });

  it("reach only the people in their audience, body included, and refuse a body over 64 KB", async () => {
    const { org, me, salesId } = await setup();
    const proposal = CompanySkill.parse(
      (
        await org.call("davi", "POST", "/admin/skills", {
          ...writing,
          name: "Sales proposal",
          mode: "optional",
          audience: { everyone: false, groupIds: [salesId] },
        })
      ).json,
    );
    expect((await me("caio")).skills).toEqual([
      {
        id: proposal.id,
        name: "Sales proposal",
        description: "Plain words and short sentences",
        mode: "optional",
        version: 1,
      },
    ]);
    expect((await me("iara")).skills).toEqual([]);
    expect((await org.call("caio", "GET", `/me/skills/${proposal.id}`)).json).toEqual({
      id: proposal.id,
      name: "Sales proposal",
      body: writing.body,
      version: 1,
      files: [],
    });
    expect((await org.call("iara", "GET", `/me/skills/${proposal.id}`)).status).toBe(404);
    expect(
      (await org.call("davi", "POST", "/admin/skills", { ...writing, body: "a".repeat(64 * 1024 + 1) })).status,
    ).toBe(400);
  });
});
