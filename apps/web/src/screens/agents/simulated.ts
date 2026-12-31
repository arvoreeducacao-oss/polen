import {
  changesAgent,
  defaultCompanyAgentPolicy,
  type AgentComputer,
  type AgentComputerChoices,
  type AgentApiKey,
  type AgentSlackChannel,
  type AgentWebhook,
  type AgentWhatsapp,
  type CompanyAgent,
  type CompanyAgentMemberView,
  type MyCompanyAgent,
} from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { settle, simulatedConnectionModels, simulatedSkillSummary } from "../company/simulated.ts";
import type { AgentsApi, WhatsappInput } from "./api.ts";

const dollars = (value: number) => Math.round(value * 1_000_000);
const companyDomain = "northwind.example.com";
const email = (local: string) => `${local}@${companyDomain}`;
const created = "2026-11-20T13:00:00.000Z";
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const itPrompt = `## Who you are
You are the IT help agent at Northwind. People write to you in the IT channel, on WhatsApp and through the support system. You answer for access, passwords, laptops and new accounts.

## How to work a message
- Read the whole thread. Whoever wrote is the one asking.
- Confirm who asked and for whom before you act.
- A new account needs the start date and the manager's name.
- Laptop: check the equipment sheet and say the model and the delivery time.
- Never ask for or write a password. For a reset, send the sign-in provider's reset link.

## How to talk
Plain words, no jargon. Say what happens, what you did and what is left.

## When to stop
- Data from another customer, payments or permissions: tell the owner and tag them in the thread.
- You don't know: say so and tag the person on rotation.`;

function displayName(local: string): string {
  return local
    .split(".")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function member(local: string, role: CompanyAgentMemberView["role"]): CompanyAgentMemberView {
  return { email: email(local), role, name: displayName(local) };
}

let agents: CompanyAgent[] = [
  {
    id: "agt-it-help",
    slug: "it-help",
    name: "IT help",
    description: "Access, passwords, laptops and new accounts",
    instructions: itPrompt,
    status: "active",
    dailyCapMicros: dollars(20),
    email: `it-help@agents.${companyDomain}`,
    members: [
      member("davi.rocha", "owner"),
      member("helena.prado", "editor"),
      member("iara.teles", "operator"),
      member("caio.mendes", "operator"),
    ],
    groups: [
      { id: "grp-engineering", name: "Engineering" },
      { id: "grp-leaders", name: "Leadership" },
    ],
    skills: [
      {
        id: "skl-writing",
        name: "Northwind writing style",
        description: "Plain words, short sentences, the Northwind way of naming things",
      },
      {
        id: "skl-onboarding",
        name: "New account for someone joining",
        description: "Steps for the account, the groups and the laptop",
      },
    ],
    policy: { browser: true, commands: true, reads: "allowed", writes: "never" },
    connectionId: "con-anthropic",
    modelId: "claude-sonnet-5-5",
    todaySpendMicros: dollars(3.8),
    places: {
      slackChannels: [{ channelId: "C0ITHELP1", name: "it-help", mode: "all", enabled: true }],
      api: { keys: 1 },
      webhook: { url: "https://hooks.northwind.example.com/it-help", lastStatus: "200", lastDeliveryAt: minutesAgo(3) },
      whatsapp: {
        displayPhone: "+1 555 0100",
        enabled: true,
        anyone: false,
        allowedSenders: 3,
        lastInboundAt: minutesAgo(42),
        lastError: null,
      },
    },
    createdAt: created,
    updatedAt: created,
  },
  {
    id: "agt-communications",
    slug: "communications",
    name: "Communications",
    description: "Posts, copy reviews and art requests",
    instructions: "",
    status: "active",
    dailyCapMicros: dollars(10),
    email: `communications@agents.${companyDomain}`,
    members: [member("bruno.sato", "owner"), member("lia.moreno", "editor")],
    groups: [],
    skills: [],
    policy: defaultCompanyAgentPolicy,
    connectionId: null,
    modelId: null,
    todaySpendMicros: dollars(1.2),
    places: { slackChannels: [], api: { keys: 0 }, webhook: null, whatsapp: null },
    createdAt: created,
    updatedAt: created,
  },
  {
    id: "agt-logistics",
    slug: "logistics",
    name: "Logistics",
    description: "Kits, shipments and swaps for the schools",
    instructions: "",
    status: "active",
    dailyCapMicros: dollars(5),
    email: `logistics@agents.${companyDomain}`,
    members: [member("lia.moreno", "owner")],
    groups: [],
    skills: [],
    policy: defaultCompanyAgentPolicy,
    connectionId: null,
    modelId: null,
    todaySpendMicros: dollars(0.4),
    places: { slackChannels: [], api: { keys: 0 }, webhook: null, whatsapp: null },
    createdAt: created,
    updatedAt: created,
  },
  {
    id: "agt-competitor-radar",
    slug: "competitor-radar",
    name: "Competitor radar",
    description: "Every Friday, what changed at competitors",
    instructions: "",
    status: "paused",
    dailyCapMicros: dollars(3),
    email: `competitor-radar@agents.${companyDomain}`,
    members: [member("caio.mendes", "owner")],
    groups: [],
    skills: [],
    policy: defaultCompanyAgentPolicy,
    connectionId: null,
    modelId: null,
    todaySpendMicros: 0,
    places: { slackChannels: [], api: { keys: 0 }, webhook: null, whatsapp: null },
    createdAt: created,
    updatedAt: created,
  },
];

const groupNames: Record<string, string> = {
  "grp-engineering": "Engineering",
  "grp-sales00": "Sales",
  "grp-success": "Customer Success",
  "grp-product": "Product",
  "grp-leaders": "Leadership",
};

function emptyScenario(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("simulate") === "empty";
}

const computerChoices: AgentComputerChoices = {
  images: ["requests", "reports"],
  networkProfiles: ["reports-db"],
  defaultDiskGi: 20,
  maxDiskGi: 500,
};

const computers = new Map<string, AgentComputer>([
  [
    "agt-it-help",
    { imageKey: "requests", diskGi: 50, networkProfile: "reports-db", identityAudiences: ["vault", "tickets"] },
  ],
]);

function computerOf(agentId: string): AgentComputer {
  return computers.get(agentId) ?? { imageKey: null, diskGi: null, networkProfile: null, identityAudiences: [] };
}

function find(agentId: string): CompanyAgent {
  const found = agents.find((agent) => agent.id === agentId);
  if (!found) throw new ApiError(404, "not_found");
  return found;
}

function replace(next: CompanyAgent): CompanyAgent {
  agents = agents.map((agent) => (agent.id === next.id ? next : agent));
  return next;
}

function signedInEmail(): string {
  const member =
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("simulate") === "member";
  return email(member ? "lia.moreno" : "iara.teles");
}

const apiKeys = new Map<string, AgentApiKey[]>([
  [
    "agt-it-help",
    [
      {
        id: "key-1",
        name: "Support system",
        prefix: "pak_k3f9Qa",
        createdBy: email("davi.rocha"),
        createdAt: "2026-11-24T14:00:00.000Z",
        lastUsedAt: minutesAgo(17),
        revokedAt: null,
      },
    ],
  ],
]);

const webhooks = new Map<string, AgentWebhook | null>([
  [
    "agt-it-help",
    {
      url: "https://hooks.northwind.example.com/it-help",
      events: ["answer.done", "answer.failed"],
      format: "standard",
      hasSecret: true,
      lastDeliveryAt: minutesAgo(3),
      lastStatus: "200",
    },
  ],
]);

const whatsapps = new Map<string, AgentWhatsapp | null>([
  [
    "agt-it-help",
    {
      phoneNumberId: "104455667788",
      displayPhone: "+1 555 0100",
      hasAccessToken: true,
      hasAppSecret: true,
      allowedSenders: ["+15550101", "+15550102", "+15550103"],
      anyone: false,
      enabled: true,
      lastInboundAt: minutesAgo(42),
      lastError: null,
      webhookUrl: "https://polen.northwind.example.com/gateway/whatsapp/webhook",
      verifyToken: "verify-token-example",
    },
  ],
]);

function randomText(length: number): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  return Array.from({ length }, () => alphabet.charAt(Math.floor(Math.random() * alphabet.length))).join("");
}

function keysOf(agent: CompanyAgent): AgentApiKey[] {
  return apiKeys.get(agent.id) ?? [];
}

function webhookOf(agent: CompanyAgent): AgentWebhook | null {
  return webhooks.get(agent.id) ?? null;
}

function whatsappOf(agent: CompanyAgent): AgentWhatsapp | null {
  return whatsapps.get(agent.id) ?? null;
}

function whatsappFrom(body: WhatsappInput, before: AgentWhatsapp | null): AgentWhatsapp {
  return {
    phoneNumberId: body.phoneNumberId,
    displayPhone: body.displayPhone,
    hasAccessToken: Boolean(body.accessToken) || (before?.hasAccessToken ?? false),
    hasAppSecret: Boolean(body.appSecret) || (before?.hasAppSecret ?? false),
    allowedSenders: body.allowedSenders,
    anyone: body.anyone,
    enabled: body.enabled,
    lastInboundAt: before?.lastInboundAt ?? null,
    lastError: before && !body.accessToken ? before.lastError : null,
    webhookUrl: "https://polen.northwind.example.com/gateway/whatsapp/webhook",
    verifyToken: before?.verifyToken ?? `wvt_${randomText(16)}`,
  };
}

function syncApi(agentId: string): void {
  const found = find(agentId);
  replace({
    ...found,
    places: { ...found.places, api: { keys: keysOf(found).filter((key) => key.revokedAt === null).length } },
  });
}

function syncWebhook(agentId: string): void {
  const found = find(agentId);
  const webhook = webhookOf(found);
  replace({
    ...found,
    places: {
      ...found.places,
      webhook: webhook
        ? { url: webhook.url, lastStatus: webhook.lastStatus, lastDeliveryAt: webhook.lastDeliveryAt }
        : null,
    },
  });
}

function syncWhatsapp(agentId: string): void {
  const found = find(agentId);
  const whatsapp = whatsappOf(found);
  replace({
    ...found,
    places: {
      ...found.places,
      whatsapp: whatsapp
        ? {
            displayPhone: whatsapp.displayPhone,
            enabled: whatsapp.enabled,
            anyone: whatsapp.anyone,
            allowedSenders: whatsapp.allowedSenders.length,
            lastInboundAt: whatsapp.lastInboundAt,
            lastError: whatsapp.lastError,
          }
        : null,
    },
  });
}

function asMine(agent: CompanyAgent | MyCompanyAgent): MyCompanyAgent | null {
  const mine = agent.members.find((item) => item.email === signedInEmail());
  if (!mine) return null;
  return { ...agent, instructions: changesAgent(mine.role) ? agent.instructions : null, myRole: mine.role };
}

function editedByMe<T extends unknown[]>(
  change: (agentId: string, ...rest: T) => Promise<CompanyAgent | MyCompanyAgent>,
): (agentId: string, ...rest: T) => Promise<MyCompanyAgent> {
  return async (agentId, ...rest) => {
    const before = asMine(find(agentId));
    if (!before || !changesAgent(before.myRole)) throw new ApiError(403, "forbidden");
    return asMine(await change(agentId, ...rest)) ?? before;
  };
}

export const simulatedAgentsApi: AgentsApi = {
  list: () => settle(() => (emptyScenario() ? [] : agents)),
  mine: () => settle(() => agents.flatMap((agent) => asMine(agent) ?? [])),
  create: (body) =>
    settle(() => {
      if (agents.some((agent) => agent.slug === body.slug)) throw new ApiError(409, "slug_taken");
      const now = new Date().toISOString();
      const agent: CompanyAgent = {
        id: `agt-${body.slug}`,
        slug: body.slug,
        name: body.name,
        description: body.description,
        instructions: "",
        status: "active",
        dailyCapMicros: body.dailyCapMicros,
        email: `${body.slug}@agents.${companyDomain}`,
        members: [],
        groups: [],
        skills: [],
        policy: defaultCompanyAgentPolicy,
        connectionId: null,
        modelId: null,
        todaySpendMicros: 0,
        places: { slackChannels: [], api: { keys: 0 }, webhook: null, whatsapp: null },
        createdAt: now,
        updatedAt: now,
      };
      agents = [...agents, agent];
      return agent;
    }),
  update: (agentId, body) =>
    settle(() => {
      const found = find(agentId);
      return replace({
        ...found,
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.instructions !== undefined ? { instructions: body.instructions } : {}),
        ...(body.dailyCapMicros !== undefined ? { dailyCapMicros: body.dailyCapMicros } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.policy !== undefined ? { policy: { ...found.policy, ...body.policy } } : {}),
        ...(body.connectionId !== undefined ? { connectionId: body.connectionId } : {}),
        ...(body.modelId !== undefined
          ? { modelId: body.modelId }
          : body.connectionId !== undefined && body.connectionId !== found.connectionId
            ? { modelId: null }
            : {}),
        ...(body.groupIds !== undefined
          ? { groups: body.groupIds.map((groupId) => ({ id: groupId, name: groupNames[groupId] ?? groupId })) }
          : {}),
        updatedAt: new Date().toISOString(),
      });
    }),
  changeMembers: (agentId, change) =>
    settle(() => {
      const found = find(agentId);
      if (change.put.some((item) => !item.email.endsWith(`@${companyDomain}`))) throw new ApiError(400, "invalid");
      const removed = new Set([...change.remove, ...change.put.map((item) => item.email)]);
      return replace({
        ...found,
        members: [
          ...found.members.filter((item) => !removed.has(item.email)),
          ...change.put.map((item) => ({ ...item, name: displayName(item.email.split("@")[0] ?? item.email) })),
        ],
        updatedAt: new Date().toISOString(),
      });
    }),
  putSkills: (agentId, skillIds) =>
    settle(() => {
      const found = find(agentId);
      const skills = [...new Set(skillIds)].map((skillId) => {
        const skill = simulatedSkillSummary(skillId);
        if (!skill) throw new ApiError(400, "invalid");
        return skill;
      });
      return replace({ ...found, skills, updatedAt: new Date().toISOString() });
    }),
  models: (agentId) => settle(() => simulatedConnectionModels(find(agentId).connectionId)),
  channels: (agentId) => settle(() => find(agentId).places.slackChannels),
  linkChannel: (agentId, body) =>
    settle(() => {
      if (agents.some((agent) => agent.places.slackChannels.some((channel) => channel.channelId === body.channelId))) {
        throw new ApiError(409, "conflict");
      }
      const found = find(agentId);
      const channel: AgentSlackChannel = {
        channelId: body.channelId,
        name: `channel-${body.channelId.slice(-4).toLowerCase()}`,
        mode: body.mode,
        enabled: body.enabled,
      };
      replace({ ...found, places: { ...found.places, slackChannels: [...found.places.slackChannels, channel] } });
      return channel;
    }),
  updateChannel: (agentId, channelId, change) =>
    settle(() => {
      const found = find(agentId);
      const current = found.places.slackChannels.find((channel) => channel.channelId === channelId);
      if (!current) throw new ApiError(404, "not_found");
      const next: AgentSlackChannel = { ...current, ...change };
      replace({
        ...found,
        places: {
          ...found.places,
          slackChannels: found.places.slackChannels.map((channel) =>
            channel.channelId === channelId ? next : channel,
          ),
        },
      });
      return next;
    }),
  unlinkChannel: (agentId, channelId) =>
    settle(() => {
      const found = find(agentId);
      replace({
        ...found,
        places: {
          ...found.places,
          slackChannels: found.places.slackChannels.filter((item) => item.channelId !== channelId),
        },
      });
    }),
  apiKeys: (agentId) => settle(() => keysOf(find(agentId))),
  createApiKey: (agentId, name) =>
    settle(() => {
      const found = find(agentId);
      const key: AgentApiKey = {
        id: `key-${keysOf(found).length + 10}`,
        name,
        prefix: `pak_${randomText(6)}`,
        createdBy: signedInEmail(),
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      };
      apiKeys.set(found.id, [...keysOf(found), key]);
      syncApi(found.id);
      return { ...key, token: `pak_${randomText(43)}` };
    }),
  revokeApiKey: (agentId, keyId) =>
    settle(() => {
      const found = find(agentId);
      const key = keysOf(found).find((item) => item.id === keyId);
      if (!key) throw new ApiError(404, "not_found");
      const revoked = { ...key, revokedAt: new Date().toISOString() };
      apiKeys.set(
        found.id,
        keysOf(found).map((item) => (item.id === keyId ? revoked : item)),
      );
      syncApi(found.id);
      return revoked;
    }),
  webhook: (agentId) => settle(() => webhookOf(find(agentId))),
  putWebhook: (agentId, body) =>
    settle(() => {
      const found = find(agentId);
      if (!body.url.startsWith("https://") || body.events.length === 0) throw new ApiError(400, "invalid");
      const webhook: AgentWebhook = {
        url: body.url,
        events: body.events,
        format: body.format ?? webhooks.get(found.id)?.format ?? "standard",
        hasSecret: true,
        lastDeliveryAt: null,
        lastStatus: null,
      };
      webhooks.set(found.id, webhook);
      syncWebhook(found.id);
      return { ...webhook, secret: `whsec_${randomText(43)}` };
    }),
  removeWebhook: (agentId) =>
    settle(() => {
      const found = find(agentId);
      webhooks.set(found.id, null);
      syncWebhook(found.id);
    }),
  testWebhook: (agentId) =>
    settle(() => {
      const found = find(agentId);
      const current = webhookOf(found);
      if (!current) throw new ApiError(404, "not_found");
      webhooks.set(found.id, { ...current, lastDeliveryAt: new Date().toISOString(), lastStatus: "200" });
      syncWebhook(found.id);
      return { delivered: true, status: "200" };
    }),
  whatsapp: (agentId) => settle(() => whatsappOf(find(agentId))),
  putWhatsapp: (agentId, body) =>
    settle(() => {
      const found = find(agentId);
      const before = whatsappOf(found);
      if (!before && (!body.accessToken || !body.appSecret)) throw new ApiError(400, "invalid");
      const next = whatsappFrom(body, before);
      whatsapps.set(found.id, next);
      syncWhatsapp(found.id);
      return next;
    }),
  removeWhatsapp: (agentId) =>
    settle(() => {
      const found = find(agentId);
      whatsapps.set(found.id, null);
      syncWhatsapp(found.id);
    }),
  putDriveFolder: (agentId, folderId) =>
    settle(() => {
      replace({ ...find(agentId), driveFolderId: folderId, updatedAt: new Date().toISOString() });
      return { folderId };
    }),
  computer: (agentId) => settle(() => ({ computer: computerOf(find(agentId).id), choices: computerChoices })),
  putComputer: (agentId, body) =>
    settle(() => {
      const found = find(agentId);
      const before = computerOf(found.id);
      if (before.diskGi !== null && (body.diskGi === null || body.diskGi < before.diskGi)) {
        throw new ApiError(400, "disk_cannot_shrink");
      }
      computers.set(found.id, body);
      return { computer: body, choices: computerChoices };
    }),
};

export const simulatedTeamAgentsApi: AgentsApi = {
  ...simulatedAgentsApi,
  update: editedByMe(simulatedAgentsApi.update),
  putSkills: editedByMe(simulatedAgentsApi.putSkills),
  putDriveFolder: async (agentId, folderId) => {
    const before = asMine(find(agentId));
    if (!before || !changesAgent(before.myRole)) throw new ApiError(403, "forbidden");
    return simulatedAgentsApi.putDriveFolder(agentId, folderId);
  },
};
