import { afterEach, describe, expect, it } from "vitest";
import {
  AgentModelChoices,
  AgentSlackChannels,
  CompanyAgent,
  CompanyEventPage,
  CompanySkill,
  CreatedAgentApiKey,
  CreatedAgentWebhook,
  MyCompany,
  MyCompanyAgent,
  MyCompanyAgents,
} from "@polen/shared";
import { domain, openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const companyKey = "sk-northwind-company-0123456789";
const prompt = "Answer in Portuguese and never share a password.";

async function setup(options: { fetch?: typeof fetch } = {}) {
  const org = await openTestOrg({
    people: ["davi", "ana", "bia", "caio", "iara"],
    fixedAdmins: ["davi"],
    ...(options.fetch ? { upstream: { fetch: options.fetch } } : {}),
  });
  orgs.push(org);
  const created = await org.call("davi", "POST", "/admin/agents", {
    slug: "help-desk",
    name: "Help Desk",
    instructions: prompt,
    dailyCapMicros: 5_000_000,
  });
  expect(created.status).toBe(201);
  const agent = CompanyAgent.parse(created.json);
  await org.call("davi", "POST", `/admin/agents/${agent.id}/members`, {
    put: [
      { email: `ana@${domain}`, role: "owner" },
      { email: `bia@${domain}`, role: "editor" },
      { email: `caio@${domain}`, role: "operator" },
    ],
  });
  const team = (path = "") => `/me/agents/${agent.id}${path}`;
  return { org, agent, team };
}

async function events(org: TestOrg) {
  return CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=100")).json).events;
}

describe("an agent's owner and editors change it without being company admins", () => {
  it("sees the prompt as owner or editor, and never as an operator", async () => {
    const { org } = await setup();
    const promptOf = async (who: string) =>
      MyCompanyAgents.parse((await org.call(who, "GET", "/me/agents")).json).agents[0]?.instructions;
    expect(await promptOf("ana")).toBe(prompt);
    expect(await promptOf("bia")).toBe(prompt);
    expect(await promptOf("caio")).toBeNull();
    expect(JSON.stringify((await org.call("caio", "GET", "/me/agents")).json)).not.toContain("never share a password");
  });

  it("changes the prompt and pauses the agent, audited under the person who changed it", async () => {
    const { org, agent, team } = await setup();
    const bia = MyCompany.parse((await org.call("bia", "GET", "/me")).json).person.id;

    const changed = await org.call("bia", "PATCH", team(), { instructions: "Answer briefly." });
    expect(changed.status).toBe(200);
    expect(MyCompanyAgent.parse(changed.json)).toMatchObject({ instructions: "Answer briefly.", myRole: "editor" });
    const paused = await org.call("ana", "PATCH", team(), { status: "paused" });
    expect(MyCompanyAgent.parse(paused.json)).toMatchObject({ status: "paused", myRole: "owner" });
    expect(CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json)).toMatchObject({
      instructions: "Answer briefly.",
      status: "paused",
    });

    const recorded = await events(org);
    expect(recorded.find((event) => event.action === "agent_changed")).toMatchObject({
      actor: { id: bia },
      detail: { fields: "instructions" },
    });
    expect(recorded.some((event) => event.action === "agent_paused")).toBe(true);
  });

  it("keeps the daily cap, the agent rules, its AI, groups, name and picture with company admins", async () => {
    const { org, team } = await setup();
    const group = await org.call("davi", "POST", "/admin/groups", { name: "Support" });
    for (const change of [
      { dailyCapMicros: 50_000_000 },
      { policy: { writes: "allowed" } },
      { policy: { browser: false } },
      { connectionId: null },
      { groupIds: [String(group.json.id)] },
      { name: "Renamed" },
      { picture: null },
      { instructions: "Answer briefly.", dailyCapMicros: 50_000_000 },
    ]) {
      expect((await org.call("bia", "PATCH", team(), change)).status).toBe(400);
    }
    const unchanged = MyCompanyAgents.parse((await org.call("bia", "GET", "/me/agents")).json).agents[0];
    expect(unchanged).toMatchObject({ instructions: prompt, dailyCapMicros: 5_000_000, name: "Help Desk" });
  });

  it("refuses operators, people off the team and the agent itself, and keeps admin routes for admins", async () => {
    const { org, agent, team } = await setup();
    org.addOwner("moss-helpdesk", { sub: `agent:${agent.id}`, email: agent.email, name: agent.name });
    expect((await org.call("caio", "PATCH", team(), { instructions: "x" })).status).toBe(403);
    expect((await org.call("caio", "GET", team("/slack-channels"))).status).toBe(403);
    expect((await org.call("iara", "PATCH", team(), { instructions: "x" })).status).toBe(404);
    expect((await org.call("iara", "GET", team("/webhook"))).status).toBe(404);
    expect((await org.call("helpdesk", "PATCH", team(), { instructions: "x" })).status).toBe(403);
    expect((await org.call("bia", "PATCH", "/me/agents/missing-agent-id", { status: "paused" })).status).toBe(404);

    for (const [method, path, payload] of [
      ["GET", `/admin/agents/${agent.id}`, undefined],
      ["PATCH", `/admin/agents/${agent.id}`, { instructions: "x" }],
      ["POST", `/admin/agents/${agent.id}/members`, { put: [{ email: `bia@${domain}`, role: "owner" }] }],
      ["PUT", `/admin/agents/${agent.id}/computer`, { image: null, networkProfile: null, diskGi: null }],
      ["GET", `/admin/agents/${agent.id}/computer`, undefined],
      ["POST", "/admin/agents", { slug: "other", name: "Other", dailyCapMicros: 1 }],
    ] as const) {
      expect((await org.call("ana", method, path, payload)).status).toBe(403);
    }
    expect((await org.call("ana", "GET", team("/computer"))).status).toBe(404);
    expect((await org.call("ana", "POST", team("/members"), { put: [] })).status).toBe(404);
  });

  it("chooses where the agent answers: Slack channels, API keys, webhook and WhatsApp", async () => {
    const { org, team } = await setup();
    const linked = await org.call("bia", "POST", team("/slack-channels"), { channelId: "C0HELP", mode: "all" });
    expect(linked.status).toBe(201);
    expect((await org.call("ana", "PATCH", team("/slack-channels/C0HELP"), { enabled: false })).status).toBe(200);
    expect(AgentSlackChannels.parse((await org.call("bia", "GET", team("/slack-channels"))).json).channels).toEqual([
      { channelId: "C0HELP", name: null, mode: "all", enabled: false },
    ]);

    const key = await org.call("bia", "POST", team("/api-keys"), { name: "Support system" });
    expect(key.status).toBe(201);
    expect(CreatedAgentApiKey.parse(key.json).createdBy).toBe(`bia@${domain}`);

    const webhook = await org.call("ana", "PUT", team("/webhook"), {
      url: "https://hooks.northwind.example.com/help",
      events: ["answer.done"],
    });
    expect(webhook.status).toBe(201);
    expect(CreatedAgentWebhook.parse(webhook.json).hasSecret).toBe(true);

    const whatsapp = await org.call("bia", "PUT", team("/whatsapp"), {
      phoneNumberId: "1234567890",
      displayPhone: "+55 11 90000-0000",
      accessToken: "whatsapp-access-token",
      appSecret: "whatsapp-app-secret",
      allowedSenders: ["+5511900000000"],
    });
    expect(whatsapp.status).toBe(201);

    const view = MyCompanyAgents.parse((await org.call("caio", "GET", "/me/agents")).json).agents[0];
    expect(view?.places).toMatchObject({
      slackChannels: [{ channelId: "C0HELP", enabled: false }],
      api: { keys: 1 },
      webhook: { url: "https://hooks.northwind.example.com/help" },
      whatsapp: { displayPhone: "+55 11 90000-0000" },
    });
    expect((await org.call("caio", "POST", team("/api-keys"), { name: "Mine" })).status).toBe(403);
    expect((await org.call("bia", "DELETE", team("/slack-channels/C0HELP"))).status).toBe(204);
  });

  it("links only the skills the person can use, and takes off any linked one", async () => {
    const { org, agent, team } = await setup();
    const publish = async (name: string, audience: unknown) => {
      const created = await org.call("davi", "POST", "/admin/skills", {
        name,
        description: `${name} skill`,
        body: `Rules of ${name}.`,
        mode: "optional",
        audience,
      });
      expect(created.status).toBe(201);
      return CompanySkill.parse(created.json);
    };
    const group = await org.call("davi", "POST", "/admin/groups", { name: "Support" });
    const groupId = String(group.json.id);
    const bia = MyCompany.parse((await org.call("bia", "GET", "/me")).json).person.id;
    await org.call("davi", "POST", `/admin/groups/${groupId}/members`, { add: [bia], remove: [] });

    const open = await publish("Style", { everyone: true });
    const support = await publish("Support", { everyone: false, groupIds: [groupId] });
    const agentOnly = await publish("Brand", { everyone: false, groupIds: [] });
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/skills`, { skillIds: [agentOnly.id] });

    const added = await org.call("bia", "PUT", team("/skills"), { skillIds: [agentOnly.id, open.id, support.id] });
    expect(added.status).toBe(200);
    expect(
      MyCompanyAgent.parse(added.json)
        .skills.map((skill) => skill.name)
        .sort(),
    ).toEqual(["Brand", "Style", "Support"]);

    expect((await org.call("ana", "PUT", team("/skills"), { skillIds: [open.id] })).status).toBe(200);
    expect((await org.call("ana", "PUT", team("/skills"), { skillIds: [open.id, support.id] })).status).toBe(403);
    expect((await org.call("ana", "PUT", team("/skills"), { skillIds: [open.id, agentOnly.id] })).status).toBe(403);
    expect(
      CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json).skills.map(
        (skill) => skill.id,
      ),
    ).toEqual([open.id]);
  });

  it("picks the model among those the agent's AI offers it, and nothing else", async () => {
    const offered = [
      { id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" },
      { id: "claude-opus-5-5", display_name: "Opus 5.5" },
    ];
    const fetchImpl = (async () => new Response(JSON.stringify({ data: offered }))) as typeof fetch;
    const { org, agent, team } = await setup({ fetch: fetchImpl });
    expect(AgentModelChoices.parse((await org.call("bia", "GET", team("/models"))).json).models).toEqual([]);
    expect((await org.call("bia", "PATCH", team(), { modelId: "claude-sonnet-5-5" })).status).toBe(400);

    const connection = await org.call("davi", "POST", "/admin/connections", {
      provider: "anthropic",
      key: companyKey,
      audience: { everyone: false, groupIds: [] },
    });
    const connectionId = String(connection.json.id);
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { connectionId });

    const models = AgentModelChoices.parse((await org.call("bia", "GET", team("/models"))).json).models;
    expect(models.map((model) => model.id).sort()).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
    expect(AgentModelChoices.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}/models`)).json)).toEqual({
      models,
    });
    const chosen = await org.call("bia", "PATCH", team(), { modelId: "claude-opus-5-5" });
    expect(MyCompanyAgent.parse(chosen.json)).toMatchObject({ connectionId, modelId: "claude-opus-5-5" });
    expect((await org.call("bia", "PATCH", team(), { modelId: "claude-haiku-1" })).status).toBe(400);
    expect(MyCompanyAgent.parse((await org.call("bia", "PATCH", team(), { modelId: null })).json).modelId).toBeNull();
    expect((await org.call("caio", "GET", team("/models"))).status).toBe(403);
  });

  it("chooses the Drive folder the agent reads, as its owner, editor or a company admin", async () => {
    const { org, agent, team } = await setup();
    const bia = MyCompany.parse((await org.call("bia", "GET", "/me")).json).person.id;
    const folderId = "fold_support_0001";
    expect((await org.call("bia", "GET", team("/drive-folder"))).json).toEqual({ folderId: null });

    const chosen = await org.call("bia", "PUT", team("/drive-folder"), { folderId });
    expect(chosen.status).toBe(200);
    expect(chosen.json).toEqual({ folderId });
    expect(CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json).driveFolderId).toBe(
      folderId,
    );
    expect(MyCompanyAgents.parse((await org.call("ana", "GET", "/me/agents")).json).agents[0]?.driveFolderId).toBe(
      folderId,
    );
    expect((await events(org)).find((event) => event.action === "agent_drive_folder_changed")).toMatchObject({
      actor: { id: bia },
      detail: { change: "chosen" },
    });

    expect((await org.call("caio", "PUT", team("/drive-folder"), { folderId: null })).status).toBe(403);
    expect((await org.call("iara", "PUT", team("/drive-folder"), { folderId: null })).status).toBe(404);
    expect((await org.call("bia", "PUT", team("/drive-folder"), { folderId: "../etc" })).status).toBe(400);
    expect((await org.call("bia", "PUT", team("/drive-folder"), { folderId, role: "editor" })).status).toBe(400);

    const removed = await org.call("davi", "PUT", `/admin/agents/${agent.id}/drive-folder`, { folderId: null });
    expect(removed.json).toEqual({ folderId: null });
    expect(CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json).driveFolderId).toBe(
      null,
    );
  });
});
