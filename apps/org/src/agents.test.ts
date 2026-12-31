import { afterEach, describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import {
  CompanyAgent,
  CompanyEventPage,
  DirectoryAgents,
  MyCompany,
  MyCompanyAgents,
  companyAllowsBrowser,
  maxAgentInstructionsChars,
} from "@polen/shared";
import { monthAndDay } from "./month.ts";
import { agentsDomain, domain, openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const companyKey = "sk-northwind-company-0123456789";

function fakeProvider() {
  const sent: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith("/models") || url.includes("/v1/models?")) {
      return new Response(JSON.stringify({ data: [{ id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" }] }));
    }
    sent.push(url);
    return new Response(
      JSON.stringify({ id: "msg_1", type: "message", usage: { input_tokens: 1000, output_tokens: 500 } }),
      { headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  return { sent, fetchImpl };
}

async function setup(options: { agentsDomain?: string | null; fetch?: typeof fetch } = {}) {
  const org = await openTestOrg({
    people: ["davi", "iara"],
    fixedAdmins: ["davi"],
    ...(options.agentsDomain === undefined ? {} : { agentsDomain: options.agentsDomain }),
    ...(options.fetch ? { upstream: { fetch: options.fetch } } : {}),
  });
  orgs.push(org);
  return { org };
}

async function withAgent(options: { fetch?: typeof fetch } = {}) {
  const { org } = await setup(options);
  const created = await org.call("davi", "POST", "/admin/agents", {
    slug: "help-desk",
    name: "Help Desk",
    description: "Answers the tech requests of the company.",
    instructions: "Answer in Portuguese and never share a password.",
    dailyCapMicros: 5_000_000,
  });
  expect(created.status).toBe(201);
  const agent = CompanyAgent.parse(created.json);
  org.addOwner("moss-helpdesk", { sub: `agent:${agent.id}`, email: agent.email, name: agent.name });
  return { org, agent };
}

async function events(org: TestOrg) {
  return CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=100")).json).events;
}

async function spendToday(org: TestOrg, personId: string, micros: number, at = Date.now()) {
  const { month, day } = monthAndDay(at, "UTC");
  await org.database.query(
    `INSERT INTO org_usage (month, day, person_id, connection_id, model, engine, cost_micros, priced, token_id)
     VALUES ($1, $2, $3, 'conn', 'claude-sonnet-5-5', 'chat', $4, true, 'tok')`,
    [month, day, personId, micros],
  );
}

describe("company agents in the admin API", () => {
  it("creates, lists, changes and pauses an agent, with an audit event for each change", async () => {
    const { org, agent } = await withAgent();
    expect(agent).toMatchObject({
      slug: "help-desk",
      name: "Help Desk",
      status: "active",
      dailyCapMicros: 5_000_000,
      email: `help-desk@${agentsDomain}`,
      members: [],
      groups: [],
      policy: { browser: true, commands: true, reads: "allowed", writes: "never" },
      connectionId: null,
      modelId: null,
      todaySpendMicros: 0,
    });
    expect(
      (await org.call("iara", "POST", "/admin/agents", { slug: "other", name: "Other", dailyCapMicros: 1 })).status,
    ).toBe(403);
    expect(
      (await org.call("davi", "POST", "/admin/agents", { slug: "help-desk", name: "Again", dailyCapMicros: 1 })).json,
    ).toEqual({ error: "slug_taken" });
    expect(
      (await org.call("davi", "POST", "/admin/agents", { slug: "Bad Slug", name: "x", dailyCapMicros: 1 })).status,
    ).toBe(400);

    const changed = await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, {
      instructions: "Answer in Portuguese.",
      dailyCapMicros: 2_000_000,
    });
    expect(changed.json).toMatchObject({ instructions: "Answer in Portuguese.", dailyCapMicros: 2_000_000 });
    expect((await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { status: "paused" })).json).toMatchObject({
      status: "paused",
    });
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { status: "active" });

    const picture = "https://avatars.slack-edge.com/2026-01-01/help-desk_512.png";
    expect((await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { picture })).json).toMatchObject({
      picture,
      status: "active",
    });
    for (const rejected of ["http://avatars.slack-edge.com/a.png", "https://images.northwind.example/a.png"]) {
      expect((await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { picture: rejected })).status).toBe(400);
    }
    expect((await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { picture: null })).json).toMatchObject({
      picture: null,
    });

    const members = await org.call("davi", "POST", `/admin/agents/${agent.id}/members`, {
      put: [
        { email: `Iara@${domain}`, role: "owner" },
        { email: `davi@${domain}`, role: "operator" },
      ],
    });
    expect(CompanyAgent.parse(members.json).members).toEqual([
      { email: `davi@${domain}`, role: "operator", name: null },
      { email: `iara@${domain}`, role: "owner", name: null },
    ]);
    const removed = await org.call("davi", "POST", `/admin/agents/${agent.id}/members`, { remove: [`davi@${domain}`] });
    expect(CompanyAgent.parse(removed.json).members).toEqual([{ email: `iara@${domain}`, role: "owner", name: null }]);
    expect(
      (
        await org.call("davi", "POST", `/admin/agents/${agent.id}/members`, {
          put: [{ email: "mallory@elsewhere.example.org", role: "editor" }],
        })
      ).status,
    ).toBe(400);

    const listed = await org.call("davi", "GET", "/admin/agents");
    expect((listed.json.agents as { slug: string }[]).map((item) => item.slug)).toEqual(["help-desk"]);
    expect((await org.call("davi", "GET", "/admin/agents/unknown-agent-id")).status).toBe(404);

    const actions = (await events(org)).map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "agent_created",
        "agent_changed",
        "agent_paused",
        "agent_resumed",
        "agent_members_changed",
      ]),
    );
    const change = (await events(org)).find((event) => event.action === "agent_changed");
    expect(change?.detail).toMatchObject({ fields: "instructions,dailyCapMicros", dailyCapTo: 2_000_000 });
  });

  it("keeps instructions up to the limit whole and refuses one character more", async () => {
    const { org, agent } = await withAgent();
    const longest = "é".repeat(maxAgentInstructionsChars);
    const kept = await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { instructions: longest });
    expect(CompanyAgent.parse(kept.json).instructions).toBe(longest);
    const tooLong = await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { instructions: `${longest}.` });
    expect([tooLong.status, tooLong.json]).toEqual([400, { error: "invalid" }]);
  });

  it("lists for a member the agents they look after, with the prompt for the owner, and names members who signed in", async () => {
    const { org, agent } = await withAgent();
    org.addOwner("moss-ana", { sub: "2002", email: `ana@${domain}`, name: "Ana Souza" });
    await org.call("ana", "GET", "/me");
    await org.call("davi", "POST", `/admin/agents/${agent.id}/members`, {
      put: [
        { email: `ana@${domain}`, role: "owner" },
        { email: `bruno@${domain}`, role: "operator" },
      ],
    });
    const view = CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json);
    expect(view.members).toEqual([
      { email: `ana@${domain}`, role: "owner", name: "Ana Souza" },
      { email: `bruno@${domain}`, role: "operator", name: null },
    ]);

    const mine = MyCompanyAgents.parse((await org.call("ana", "GET", "/me/agents")).json);
    expect(mine.agents.map((item) => ({ slug: item.slug, myRole: item.myRole }))).toEqual([
      { slug: "help-desk", myRole: "owner" },
    ]);
    expect(mine.agents[0]?.instructions).toBe("Answer in Portuguese and never share a password.");
    expect(MyCompanyAgents.parse((await org.call("iara", "GET", "/me/agents")).json).agents).toEqual([]);
    expect((await org.call("helpdesk", "GET", "/me/agents")).status).toBe(403);
  });

  it("keeps the agent out of the people, the directory feed and the people counts", async () => {
    const { org, agent } = await withAgent();
    await org.call("iara", "GET", "/me");
    const people = (await org.call("davi", "GET", "/admin/people")).json as { people: { email: string }[] };
    expect(people.people.map((person) => person.email)).not.toContain(agent.email);
    const feed = JSON.stringify((await org.feed("?after=0")).json);
    expect(feed).not.toContain(agent.email);
    expect((await org.call("davi", "GET", "/admin/directory")).json).toMatchObject({ people: 2 });
    expect((await org.call("davi", "PATCH", `/admin/people/${agent.id}`, { role: "admin" })).status).toBe(404);
    expect((await org.call("davi", "PUT", `/admin/people/${agent.id}/access`, { access: "removed" })).status).toBe(404);
  });

  it("refuses to create agents while the service has no agents domain", async () => {
    const { org } = await setup({ agentsDomain: null });
    const created = await org.call("davi", "POST", "/admin/agents", {
      slug: "help-desk",
      name: "x",
      dailyCapMicros: 1,
    });
    expect(created).toEqual({ status: 503, json: { error: "unavailable" } });
  });
});

describe("an agent's computer", () => {
  it("runs commands on its own computer until an admin turns them off", async () => {
    const { org, agent } = await withAgent();
    expect((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json).toMatchObject({
      policy: { commands: true },
    });
    const off = await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { policy: { commands: false } });
    expect(off.json).toMatchObject({ policy: { commands: false, browser: true } });
    const me = MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json);
    expect(me.policies.code.where).toEqual({ computer: false, cloud: false });
    expect(me.policies.code.agents).toEqual([]);
    expect(me.policies.alwaysAsk.runCommands).toBe(true);
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { policy: { commands: true } });
    const back = MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json);
    expect(back.policies.code.where).toEqual({ computer: false, cloud: true });
    expect(back.policies.code.agents).toEqual(["moss"]);
    expect(back.policies.alwaysAsk).toMatchObject({ runCommands: false, publishCode: true, sendMessages: true });
  });

  it("is told it works alone, and a person's view is not", async () => {
    const { org } = await withAgent();
    expect(MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).autonomous).toBe(true);
    expect(MyCompany.parse((await org.call("davi", "GET", "/me")).json).autonomous).toBeUndefined();
  });

  it("reads the agent's company view, with its instructions as an always-on company skill", async () => {
    const { org, agent } = await withAgent();
    const me = MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json);
    expect(me.person).toEqual({ id: agent.id, name: "Help Desk", email: agent.email, role: "member", groups: [] });
    expect(me.policies).toMatchObject({
      bring: { ownPlans: false, ownApiKeys: false, localModels: false },
      privacy: { incognito: false },
      code: { where: { computer: false, cloud: true }, agents: ["moss"], browser: true },
      alwaysAsk: { publishCode: true, sendMessages: true, runCommands: false },
    });
    expect(companyAllowsBrowser(me.policies)).toBe(true);
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { policy: { browser: false } });
    expect(companyAllowsBrowser(MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).policies)).toBe(false);
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { policy: { browser: true } });
    expect(me.skills).toEqual([
      { id: agent.id, name: "Help Desk", description: agent.description, mode: "always", version: 1 },
    ]);
    expect(me.ownSkills).toBe(false);
    expect(me.connectors).toMatchObject({ allowed: [], custom: "blocked", managed: [] });
    expect(me.limit).toMatchObject({ spentMicros: 0, limitMicros: 5_000_000, state: "ok", groupId: null });
    expect(Date.parse(me.limit.resetsAt) - Date.now()).toBeLessThanOrEqual(86_400_000);

    const skill = await org.call("helpdesk", "GET", `/me/skills/${agent.id}`);
    expect(skill.json).toMatchObject({
      id: agent.id,
      body: "Answer in Portuguese and never share a password.",
      version: 1,
    });
    expect((await org.call("helpdesk", "GET", "/me/skills/another-skill-id")).status).toBe(404);
    for (const person of ["iara", "davi"]) {
      const view = await org.call(person, "GET", "/me");
      expect(MyCompany.parse(view.json).skills.map((item) => item.id)).not.toContain(agent.id);
      expect(JSON.stringify(view.json)).not.toContain("never share a password");
      expect((await org.call(person, "GET", `/me/skills/${agent.id}`)).status).toBe(404);
    }
    const companySkills = await org.call("davi", "GET", "/admin/skills");
    expect(JSON.stringify(companySkills.json)).not.toContain(agent.id);

    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { instructions: "Answer briefly." });
    expect(MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).skills[0]?.version).toBe(2);
    expect((await org.call("helpdesk", "GET", `/me/skills/${agent.id}`)).json).toMatchObject({
      body: "Answer briefly.",
    });
  });

  it("belongs to the groups the admin gives it, for models and for the identity it carries", async () => {
    const provider = fakeProvider();
    const { org, agent } = await withAgent({ fetch: provider.fetchImpl });
    const support = String((await org.call("davi", "POST", "/admin/groups", { name: "Support" })).json.id);
    const connection = await org.call("davi", "POST", "/admin/connections", {
      provider: "anthropic",
      key: companyKey,
      audience: { everyone: false, groupIds: [support] },
    });
    const connectionId = String(connection.json.id);
    expect(MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).connections).toEqual([]);

    const changed = await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { groupIds: [support] });
    expect(CompanyAgent.parse(changed.json).groups).toEqual([{ id: support, name: "Support" }]);
    const me = MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json);
    expect(me.person.groups).toEqual([{ id: support, name: "Support" }]);
    expect(me.connections.map((item) => item.id)).toEqual([connectionId]);
    expect(
      (await org.call("helpdesk", "POST", "/engine/proxy-tokens", { engine: "chat", connectionId, sessionId: "s1" }))
        .status,
    ).toBe(201);

    const members = (await org.call("davi", "GET", `/admin/groups/${support}/members`)).json as { people: unknown[] };
    expect(members.people).toEqual([]);
    expect(
      (await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { groupIds: ["unknown-group-id"] })).status,
    ).toBe(400);
    const change = (await events(org)).find(
      (event) => event.action === "agent_changed" && event.detail.fields === "groups",
    );
    expect(change).toBeDefined();
    await org.call("davi", "DELETE", `/admin/groups/${support}`);
    expect(MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).person.groups).toEqual([]);
  });

  it("uses its own model connection even when the connection is open to nobody", async () => {
    const provider = fakeProvider();
    const { org, agent } = await withAgent({ fetch: provider.fetchImpl });
    const connection = await org.call("davi", "POST", "/admin/connections", {
      provider: "anthropic",
      key: companyKey,
      audience: { everyone: false, groupIds: [] },
    });
    const connectionId = String(connection.json.id);
    const connectionsOf = async (who: string) =>
      MyCompany.parse((await org.call(who, "GET", "/me")).json).connections.map((item) => item.id);
    expect(await connectionsOf("helpdesk")).toEqual([]);
    expect(
      (await org.call("helpdesk", "POST", "/engine/proxy-tokens", { engine: "chat", connectionId, sessionId: "s1" }))
        .status,
    ).toBe(403);

    expect(
      (await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { connectionId: "unknown-connection" })).status,
    ).toBe(400);
    const changed = await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { connectionId });
    expect(CompanyAgent.parse(changed.json).connectionId).toBe(connectionId);
    expect(await connectionsOf("helpdesk")).toEqual([connectionId]);
    expect(await connectionsOf("iara")).toEqual([]);
    const issued = await org.call("helpdesk", "POST", "/engine/proxy-tokens", {
      engine: "chat",
      connectionId,
      sessionId: "s1",
    });
    expect(issued.status).toBe(201);
    const answered = await org.request(`/org/v1/connections/${connectionId}/anthropic/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${String(issued.json.token)}`,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 10, messages: [{ role: "user", content: "Hi" }] }),
    });
    expect(answered.status).toBe(200);
    await answered.text();

    expect((await org.call("davi", "DELETE", `/admin/connections/${connectionId}`)).status).toBe(204);
    expect(
      CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json).connectionId,
    ).toBeNull();
  });

  it("runs on the model an admin picks from its own connection, and refuses one the connection does not offer", async () => {
    const offered = [
      { id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" },
      { id: "northwind-chat-1", display_name: "Northwind Chat" },
    ];
    const fetchImpl = (async () => new Response(JSON.stringify({ data: offered }))) as typeof fetch;
    const { org, agent } = await withAgent({ fetch: fetchImpl });
    const connection = await org.call("davi", "POST", "/admin/connections", {
      provider: "anthropic",
      key: companyKey,
      audience: { everyone: false, groupIds: [] },
    });
    const connectionId = String(connection.json.id);
    const patch = (body: Record<string, unknown>) => org.call("davi", "PATCH", `/admin/agents/${agent.id}`, body);
    const agentModel = async () => MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).agentModel;

    expect((await patch({ modelId: "claude-sonnet-5-5" })).status).toBe(400);
    const chosen = await patch({ connectionId, modelId: "claude-sonnet-5-5" });
    expect(CompanyAgent.parse(chosen.json)).toMatchObject({ connectionId, modelId: "claude-sonnet-5-5" });
    expect(await agentModel()).toEqual({ connectionId, modelId: "claude-sonnet-5-5" });
    expect((await patch({ modelId: "claude-opus-1" })).status).toBe(400);
    expect((await patch({ modelId: "northwind-chat-1" })).status).toBe(400);
    expect(CompanyAgent.parse((await patch({ name: "Help Desk" })).json).modelId).toBe("claude-sonnet-5-5");

    const cleared = await patch({ connectionId: null });
    expect(CompanyAgent.parse(cleared.json)).toMatchObject({ connectionId: null, modelId: null });
    expect(await agentModel()).toBeNull();

    const created = await org.call("davi", "POST", "/admin/agents", {
      slug: "ops-desk",
      name: "Ops Desk",
      dailyCapMicros: 1_000_000,
      connectionId,
      modelId: "claude-sonnet-5-5",
    });
    expect(created.status).toBe(201);
    expect(CompanyAgent.parse(created.json).modelId).toBe("claude-sonnet-5-5");
    expect(
      (
        await org.call("davi", "POST", "/admin/agents", {
          slug: "no-model",
          name: "No Model",
          dailyCapMicros: 1_000_000,
          modelId: "claude-sonnet-5-5",
        })
      ).status,
    ).toBe(400);
  });

  it("never acts as an admin or a person, and stops while the agent is paused", async () => {
    const { org, agent } = await withAgent();
    expect((await org.call("helpdesk", "GET", "/admin/agents")).status).toBe(403);
    expect((await org.call("helpdesk", "GET", "/me/notifications")).status).toBe(403);
    expect(
      (await org.call("helpdesk", "POST", "/me/connector-requests", { name: "x", url: "https://x.example.com" }))
        .status,
    ).toBe(403);

    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { status: "paused" });
    expect((await org.call("helpdesk", "GET", "/me")).status).toBe(403);
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { status: "active" });
    expect((await org.call("helpdesk", "GET", "/me")).status).toBe(200);

    org.addOwner("moss-spoofed", { sub: `agent:${agent.id}`, email: `help-desk@${domain}`, name: null });
    expect((await org.call("spoofed", "GET", "/me")).status).toBe(403);
    org.addOwner("moss-sneaky", { sub: "1001", email: agent.email, name: null });
    expect((await org.call("sneaky", "GET", "/me")).status).toBe(403);
    org.addOwner("moss-ghost", { sub: "agent:unknown-agent-id", email: `ghost@${agentsDomain}`, name: null });
    expect((await org.call("ghost", "GET", "/me")).status).toBe(403);
  });

  it("meters the agent's model spend under the agent and stops it at the daily cap", async () => {
    const provider = fakeProvider();
    const { org, agent } = await withAgent({ fetch: provider.fetchImpl });
    const connection = await org.call("davi", "POST", "/admin/connections", {
      provider: "anthropic",
      key: companyKey,
      audience: { everyone: true },
    });
    const connectionId = String(connection.json.id);
    const me = MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json);
    expect(me.connections.map((item) => item.id)).toEqual([connectionId]);

    const call = async () => {
      const issued = await org.call("helpdesk", "POST", "/engine/proxy-tokens", {
        engine: "chat",
        connectionId,
        sessionId: "chat-1",
      });
      expect(issued.status).toBe(201);
      return org.request(`/org/v1/connections/${connectionId}/anthropic/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${String(issued.json.token)}`,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: "claude-sonnet-5-5",
          max_tokens: 10,
          messages: [{ role: "user", content: "Hi" }],
        }),
      });
    };

    const answered = await call();
    expect(answered.status).toBe(200);
    await answered.text();
    const usage = await org.database.query<{ person_id: string }>("SELECT person_id FROM org_usage");
    expect(usage.rows.map((row) => row.person_id)).toEqual([agent.id]);

    await spendToday(org, agent.id, 50_000_000, Date.now() - 2 * 86_400_000);
    const earlierDays = await call();
    expect(earlierDays.status).toBe(200);
    await earlierDays.text();

    await spendToday(org, agent.id, 5_000_000);
    const refused = await call();
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { type: "polen_limit_reached" } });
    expect(MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).limit.state).toBe("blocked");
    const listed = CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json);
    expect(listed.todaySpendMicros).toBeGreaterThanOrEqual(5_000_000);
    expect(listed.todaySpendMicros).toBeLessThan(50_000_000);
    expect(provider.sent).toHaveLength(2);
  });
});

describe("company agents for the Drive", () => {
  it("lists each agent with the person who configured it, only to the Drive", async () => {
    const { org, agent } = await withAgent();
    const read = (service: "drive" | "gateway") =>
      org.request("/org/internal/agents", {
        headers: {
          ...deviceHeaders(
            signDeviceCall({
              key: deriveServiceKey(org.master, service),
              device: { kind: "service", name: service },
              method: "GET",
              target: "/org/internal/agents",
              body: "",
            }),
          ),
        },
      });
    const davi = await org.database.query<{ id: string }>("SELECT id FROM org_people WHERE email = $1", [
      `davi@${domain}`,
    ]);
    const listed = DirectoryAgents.parse(await (await read("drive")).json());
    expect(listed.agents).toEqual([
      {
        id: agent.id,
        email: `help-desk@${agentsDomain}`,
        name: "Help Desk",
        active: true,
        configuredBy: davi.rows[0]?.id,
        driveFolderId: null,
      },
    ]);
    expect((await read("gateway")).status).toBe(401);
    expect((await org.request("/org/internal/agents")).status).toBe(401);
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { status: "paused" });
    expect(DirectoryAgents.parse(await (await read("drive")).json()).agents[0]?.active).toBe(false);

    await org.call("davi", "POST", `/admin/agents/${agent.id}/members`, {
      put: [{ email: `iara@${domain}`, role: "editor" }],
    });
    await org.call("iara", "PUT", `/me/agents/${agent.id}/drive-folder`, { folderId: "fold_support_0001" });
    const iara = await org.database.query<{ id: string }>("SELECT id FROM org_people WHERE email = $1", [
      `iara@${domain}`,
    ]);
    expect(DirectoryAgents.parse(await (await read("drive")).json()).agents[0]).toMatchObject({
      configuredBy: iara.rows[0]?.id,
      driveFolderId: "fold_support_0001",
    });
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/drive-folder`, { folderId: null });
    expect(DirectoryAgents.parse(await (await read("drive")).json()).agents[0]).toMatchObject({
      configuredBy: davi.rows[0]?.id,
      driveFolderId: null,
    });
  });
});
