import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  AgentSlackChannelId,
  CompanyAgentMembersBody,
  CreateAgentApiKeyBody,
  CreateCompanyAgentBody,
  LinkAgentSlackChannelBody,
  OrgId,
  PutAgentComputerBody,
  PutAgentDriveFolderBody,
  PutCompanyAgentSkillsBody,
  PutAgentWebhookBody,
  PutAgentWhatsappBody,
  UpdateAgentSlackChannelBody,
  UpdateCompanyAgentBody,
  UpdateMyCompanyAgentBody,
  canUse,
  changesAgent,
  maxAgentDiskGi,
  type AgentComputerChoices,
  type AgentDriveFolder,
  type AgentModelChoices,
  type AgentWebhookPayload,
} from "@polen/shared";
import {
  assertWebhookAddress,
  createAgentApiKey,
  deleteAgentWebhook,
  linkSlackChannel,
  listAgentApiKeys,
  listSlackChannels,
  putAgentWebhook,
  readAgentWebhook,
  readWebhookTarget,
  recordWebhookDelivery,
  revokeAgentApiKey,
  sendWebhook,
  setSlackChannelName,
  unlinkSlackChannel,
  updateSlackChannel,
} from "./agent-places.ts";
import { computerChanges, putAgentComputer, readAgentComputer } from "./agent-computers.ts";
import { messageIdOfResponse } from "./agent-responses.ts";
import { instructionsHash, listAgentTurns, maxTurnsListed } from "./agent-turn-records.ts";
import {
  agentById,
  agentBySlug,
  agentModelChoices,
  agentRoleOf,
  agentView,
  changeAgentMembers,
  createAgent,
  listAgents,
  myAgentView,
  putAgentSkills,
  setAgentDriveFolder,
  updateAgent,
  type AgentRow,
} from "./agents.ts";
import { deleteAgentWhatsapp, putAgentWhatsapp, readAgentWhatsapp } from "./agent-whatsapp.ts";
import { recordEvent } from "./audit.ts";
import { auditSource, type OrgEnv } from "./auth.ts";
import { OrgFailure, groupsOf, newOrgId } from "./directory.ts";
import { body, idParam } from "./http.ts";
import { listSkills } from "./policies.ts";
import { readSlackAppSecrets } from "./slack-app.ts";
import { SlackWebApi } from "./slack/web-api.ts";
import type { HostLookup } from "./upstream.ts";

export type AgentAdminDeps = {
  sql: Sql;
  agentsDomain: string | null;
  allowedDomains: readonly string[];
  secretKey: Buffer;
  publicUrl: string | null;
  slackFetch: typeof fetch;
  webhookFetch: typeof fetch;
  lookup: HostLookup;
  computerChoices?: AgentComputerChoices;
  traced?: boolean;
  now?: () => number;
};

const TurnsQuery = z
  .object({
    conversation: z.string().trim().min(1).max(512).optional(),
    message: z.string().trim().min(1).max(100).optional(),
    before: z.iso.datetime({ offset: true }).optional(),
    limit: z.coerce.number().int().min(1).max(maxTurnsListed).default(50),
  })
  .strict();

function changedFields(before: AgentRow, after: AgentRow): string[] {
  const fields: string[] = [];
  if (before.name !== after.name) fields.push("name");
  if (before.description !== after.description) fields.push("description");
  if (before.instructions !== after.instructions) fields.push("instructions");
  if (before.daily_cap_micros !== after.daily_cap_micros) fields.push("dailyCapMicros");
  if (before.browser !== after.browser) fields.push("browser");
  if (before.commands !== after.commands) fields.push("commands");
  if (before.connector_reads !== after.connector_reads) fields.push("reads");
  if (before.connector_writes !== after.connector_writes) fields.push("writes");
  if (before.connection_id !== after.connection_id) fields.push("connection");
  if (before.model_id !== after.model_id) fields.push("model");
  return fields;
}

async function changeAgent(
  sql: Sql,
  c: Context<OrgEnv>,
  agentId: string,
  change: UpdateCompanyAgentBody,
): Promise<string> {
  const { before, after, groupsChanged } = await updateAgent(sql, agentId, change);
  const source = auditSource(c.get("caller"));
  const object = { kind: "agent", id: after.id, label: after.name };
  const fields = [...changedFields(before, after), ...(groupsChanged ? ["groups"] : [])];
  if (fields.length > 0) {
    await recordEvent(sql, source, {
      action: "agent_changed",
      object,
      detail: {
        fields: fields.join(","),
        ...(fields.includes("dailyCapMicros")
          ? { dailyCapFrom: before.daily_cap_micros, dailyCapTo: after.daily_cap_micros }
          : {}),
      },
    });
  }
  if (before.status !== after.status) {
    await recordEvent(sql, source, { action: after.status === "paused" ? "agent_paused" : "agent_resumed", object });
  }
  return after.id;
}

async function changeSkills(
  sql: Sql,
  c: Context<OrgEnv>,
  agentId: string,
  skillIds: readonly string[],
  addable?: (skillId: string) => boolean,
): Promise<string> {
  const { agent, added, removed } = await putAgentSkills(sql, agentId, skillIds, addable ? { addable } : {});
  if (added.length > 0 || removed.length > 0) {
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "agent_skills_changed",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: { added: added.length, removed: removed.length, total: new Set(skillIds).size },
    });
  }
  return agent.id;
}

function agentPlaceRoutes(deps: AgentAdminDeps): Hono<OrgEnv> {
  const { sql } = deps;
  const now = deps.now ?? Date.now;
  const places = new Hono<OrgEnv>();

  const agentOrMissing = async (id: string) => {
    const agent = await agentById(sql, id);
    if (!agent) throw new OrgFailure("not_found", 404);
    return agent;
  };

  const channelNameOf = async (channelId: string): Promise<string | null> => {
    try {
      const slack = await readSlackAppSecrets(sql, deps.secretKey);
      return slack ? await new SlackWebApi(slack.botToken, deps.slackFetch).channelName(channelId) : null;
    } catch {
      return null;
    }
  };

  places.get("/drive-folder", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    return c.json({ folderId: agent.drive_folder_id } satisfies AgentDriveFolder);
  });

  places.put("/drive-folder", async (c) => {
    const { folderId } = await body(c, PutAgentDriveFolderBody);
    const caller = c.get("caller");
    const { agent, changed } = await setAgentDriveFolder(sql, idParam(c), folderId, caller.personId);
    if (changed) {
      await recordEvent(sql, auditSource(caller), {
        action: "agent_drive_folder_changed",
        object: { kind: "agent", id: agent.id, label: agent.name },
        detail: { change: folderId === null ? "removed" : "chosen" },
      });
    }
    return c.json({ folderId } satisfies AgentDriveFolder);
  });

  places.get("/models", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    return c.json({ models: await agentModelChoices(sql, agent) } satisfies AgentModelChoices);
  });

  places.get("/slack-channels", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    for (const channel of await listSlackChannels(sql, agent.id)) {
      if (channel.name === null)
        await setSlackChannelName(sql, channel.channelId, await channelNameOf(channel.channelId));
    }
    return c.json({ channels: await listSlackChannels(sql, agent.id) });
  });

  places.post("/slack-channels", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    const input = await body(c, LinkAgentSlackChannelBody);
    const { channel, created } = await linkSlackChannel(sql, agent.id, input, await channelNameOf(input.channelId));
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "agent_channel_changed",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: {
        change: created ? "linked" : "updated",
        channelId: channel.channelId,
        mode: channel.mode,
        enabled: channel.enabled,
      },
    });
    return c.json(channel, created ? 201 : 200);
  });

  places.patch("/slack-channels/:channelId", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    const channelId = AgentSlackChannelId.safeParse(c.req.param("channelId"));
    if (!channelId.success) throw new OrgFailure("not_found", 404);
    const change = await body(c, UpdateAgentSlackChannelBody);
    const channel = await updateSlackChannel(sql, agent.id, channelId.data, change);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "agent_channel_changed",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: { change: "updated", channelId: channel.channelId, mode: channel.mode, enabled: channel.enabled },
    });
    return c.json(channel);
  });

  places.delete("/slack-channels/:channelId", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    const channelId = AgentSlackChannelId.safeParse(c.req.param("channelId"));
    if (!channelId.success) throw new OrgFailure("not_found", 404);
    const channel = await unlinkSlackChannel(sql, agent.id, channelId.data);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "agent_channel_changed",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: { change: "unlinked", channelId: channel.channelId },
    });
    return c.body(null, 204);
  });

  places.get("/api-keys", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    return c.json({ keys: await listAgentApiKeys(sql, agent.id) });
  });

  places.post("/api-keys", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    const input = await body(c, CreateAgentApiKeyBody);
    const caller = c.get("caller");
    const key = await createAgentApiKey(sql, agent.id, { name: input.name, createdBy: caller.email });
    await recordEvent(sql, auditSource(caller), {
      action: "agent_api_key_created",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: { keyId: key.id, name: key.name },
    });
    return c.json(key, 201);
  });

  places.delete("/api-keys/:keyId", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    const keyId = OrgId.safeParse(c.req.param("keyId"));
    if (!keyId.success) throw new OrgFailure("not_found", 404);
    const key = await revokeAgentApiKey(sql, agent.id, keyId.data, new Date(now()));
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "agent_api_key_revoked",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: { keyId: key.id, name: key.name },
    });
    return c.json(key);
  });

  places.get("/webhook", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    return c.json({ webhook: await readAgentWebhook(sql, agent.id) });
  });

  places.put("/webhook", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    const input = await body(c, PutAgentWebhookBody);
    await assertWebhookAddress(input.url, deps.lookup);
    const { webhook, replaced } = await putAgentWebhook(sql, deps.secretKey, agent.id, input);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "agent_webhook_changed",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: { change: replaced ? "replaced" : "created", events: input.events.join(","), format: webhook.format },
    });
    return c.json(webhook, replaced ? 200 : 201);
  });

  places.delete("/webhook", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    await deleteAgentWebhook(sql, agent.id);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "agent_webhook_changed",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: { change: "removed" },
    });
    return c.body(null, 204);
  });

  places.get("/whatsapp", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    return c.json({ whatsapp: await readAgentWhatsapp(sql, agent.id, deps.publicUrl) });
  });

  places.put("/whatsapp", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    const input = await body(c, PutAgentWhatsappBody);
    const { whatsapp, created } = await putAgentWhatsapp(sql, deps.secretKey, agent.id, input, deps.publicUrl);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "agent_whatsapp_changed",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: {
        change: created ? "created" : "updated",
        enabled: whatsapp.enabled,
        anyone: whatsapp.anyone,
        allowedSenders: whatsapp.allowedSenders.length,
        accessTokenChanged: input.accessToken !== undefined,
        appSecretChanged: input.appSecret !== undefined,
      },
    });
    return c.json({ whatsapp }, created ? 201 : 200);
  });

  places.delete("/whatsapp", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    await deleteAgentWhatsapp(sql, agent.id);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "agent_whatsapp_changed",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: { change: "removed" },
    });
    return c.body(null, 204);
  });

  places.post("/webhook/test", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    const target = await readWebhookTarget(sql, deps.secretKey, agent.id);
    if (!target) throw new OrgFailure("not_found", 404);
    const testId = newOrgId();
    const payload: AgentWebhookPayload = {
      event: "answer.done",
      agent: { slug: agent.slug, name: agent.name },
      messageId: "test",
      source: "api",
      threadKey: null,
      metadata: null,
      answer: "This is a test delivery.",
      at: new Date(now()).toISOString(),
    };
    const message =
      target.format === "standard"
        ? {
            id: `wh_test_${testId}`,
            payload: {
              id: `evt_test_${testId}`,
              object: "event",
              type: "webhook.test",
              created_at: Math.floor(now() / 1000),
              data: { model: agent.slug },
            },
          }
        : { id: "test", payload };
    const delivery = await sendWebhook(
      { fetch: deps.webhookFetch, lookup: deps.lookup, now, sleep: async () => undefined },
      target,
      message,
      1,
    );
    await recordWebhookDelivery(sql, agent.id, delivery, new Date(now()));
    return c.json(delivery);
  });

  return places;
}

export function agentAdminRoutes(deps: AgentAdminDeps): Hono<OrgEnv> {
  const { sql } = deps;
  const now = deps.now ?? Date.now;
  const app = new Hono<OrgEnv>();

  const agentOrMissing = async (id: string) => {
    const agent = await agentById(sql, id);
    if (!agent) throw new OrgFailure("not_found", 404);
    return agent;
  };

  app.get("/agents", async (c) => c.json({ agents: await listAgents(sql, now) }));

  app.post("/agents", async (c) => {
    const input = await body(c, CreateCompanyAgentBody);
    const caller = c.get("caller");
    const agent = await createAgent(sql, input, { agentsDomain: deps.agentsDomain, createdBy: caller.personId });
    await recordEvent(sql, auditSource(caller), {
      action: "agent_created",
      object: { kind: "agent", id: agent.id, label: agent.name },
      detail: { slug: agent.slug, dailyCapMicros: agent.daily_cap_micros, groups: input.groupIds.length },
    });
    return c.json(await agentView(sql, agent.id, now), 201);
  });

  app.get("/agents/:id", async (c) => c.json(await agentView(sql, idParam(c), now)));

  app.get("/agents/:id/turns", async (c) => {
    const key = idParam(c);
    const agent = (await agentById(sql, key)) ?? (await agentBySlug(sql, key));
    if (!agent) throw new OrgFailure("not_found", 404);
    const query = TurnsQuery.safeParse(c.req.query());
    if (!query.success) throw new OrgFailure("invalid", 400);
    const { conversation, message, before, limit } = query.data;
    const turns = await listAgentTurns(sql, {
      agentId: agent.id,
      conversationKey: conversation,
      messageId: message === undefined ? undefined : (messageIdOfResponse(message) ?? message),
      before: before === undefined ? undefined : new Date(before),
      limit,
      traced: deps.traced ?? false,
    });
    return c.json({
      agent: {
        id: agent.id,
        slug: agent.slug,
        instructions: { version: agent.instructions_version, hash: instructionsHash(agent.instructions) },
      },
      turns,
    });
  });

  app.patch("/agents/:id", async (c) => {
    const id = await changeAgent(sql, c, idParam(c), await body(c, UpdateCompanyAgentBody));
    return c.json(await agentView(sql, id, now));
  });

  app.post("/agents/:id/members", async (c) => {
    const change = await body(c, CompanyAgentMembersBody);
    const { agent, changed } = await changeAgentMembers(sql, idParam(c), change, deps.allowedDomains);
    if (changed > 0) {
      await recordEvent(sql, auditSource(c.get("caller")), {
        action: "agent_members_changed",
        object: { kind: "agent", id: agent.id, label: agent.name },
        detail: { changed, put: change.put.length, removed: change.remove.length },
      });
    }
    return c.json(await agentView(sql, agent.id, now));
  });

  app.put("/agents/:id/skills", async (c) => {
    const { skillIds } = await body(c, PutCompanyAgentSkillsBody);
    const id = await changeSkills(sql, c, idParam(c), skillIds);
    return c.json(await agentView(sql, id, now));
  });

  const computerChoices: AgentComputerChoices = deps.computerChoices ?? {
    images: [],
    networkProfiles: [],
    defaultDiskGi: null,
    maxDiskGi: maxAgentDiskGi,
  };

  app.get("/agents/:id/computer", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    return c.json({ computer: await readAgentComputer(sql, agent.id), choices: computerChoices });
  });

  app.put("/agents/:id/computer", async (c) => {
    const agent = await agentOrMissing(idParam(c));
    const input = await body(c, PutAgentComputerBody);
    const source = auditSource(c.get("caller"));
    const computer = await putAgentComputer(sql, agent.id, input, computerChoices, async (tx, before, after) => {
      const detail = computerChanges(before, after);
      if (Object.keys(detail).length === 0) return;
      await recordEvent(tx, source, {
        action: "agent_computer_changed",
        object: { kind: "agent", id: agent.id, label: agent.name },
        detail,
      });
    });
    return c.json({ computer, choices: computerChoices });
  });

  app.route("/agents/:id", agentPlaceRoutes(deps));

  return app;
}

export function agentTeamRoutes(deps: AgentAdminDeps): Hono<OrgEnv> {
  const { sql } = deps;
  const now = deps.now ?? Date.now;
  const app = new Hono<OrgEnv>();

  app.use("*", async (c, next) => {
    const caller = c.get("caller");
    if (caller.agentId !== null) return c.json({ error: "forbidden" }, 403);
    const role = await agentRoleOf(sql, idParam(c), caller.email);
    if (role === null) throw new OrgFailure("not_found", 404);
    if (!changesAgent(role)) return c.json({ error: "forbidden" }, 403);
    await next();
  });

  app.patch("/", async (c) => {
    const id = await changeAgent(sql, c, idParam(c), await body(c, UpdateMyCompanyAgentBody));
    return c.json(await myAgentView(sql, id, c.get("caller").email, now));
  });

  app.put("/skills", async (c) => {
    const { skillIds } = await body(c, PutCompanyAgentSkillsBody);
    const caller = c.get("caller");
    const groupIds = (await groupsOf(sql, caller.personId)).map((group) => group.id);
    const usable = new Set(
      (await listSkills(sql)).filter((skill) => canUse(skill.audience, groupIds)).map((skill) => skill.id),
    );
    const id = await changeSkills(sql, c, idParam(c), skillIds, (skillId) => usable.has(skillId));
    return c.json(await myAgentView(sql, id, caller.email, now));
  });

  app.route("/", agentPlaceRoutes(deps));

  return app;
}
