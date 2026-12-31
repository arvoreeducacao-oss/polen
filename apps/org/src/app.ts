import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { DeviceCallVerifier } from "@polen/identity/device";
import {
  AskCompanyConnectorBody,
  CompanySkillFileDigest,
  EmailNotificationsUpdate,
  AgentOutputFileUpload,
  KeepPhoneWidgetBody,
  myPhoneWidgetsPath,
  agentInputFilesPath,
  companySkillPackagesPath,
  maxAgentOutputUploadBytes,
  maxCompanyChatUploadBytes,
  maxCompanySkillPackageRequestBytes,
  type AgentComputerChoices,
  type LiveTokenMinter,
} from "@polen/shared";
import { adminRoutes } from "./admin-routes.ts";
import { agentApiRoutes } from "./agent-api-routes.ts";
import { skillPublishRoutes } from "./skill-publish-routes.ts";
import { agentTeamRoutes } from "./agent-routes.ts";
import { agentInputFile, saveAgentOutputFile } from "./agent-direct.ts";
import { agentResponsesRoutes } from "./agent-responses.ts";
import type { AgentTurns } from "./agent-turns.ts";
import { orgDeviceAuth, requirePerson, type OrgAuthDeps, type OrgEnv } from "./auth.ts";
import type { DeviceInventory } from "./devices.ts";
import { OrgFailure, groupsOf } from "./directory.ts";
import { colmeiaRoutes } from "./colmeia.ts";
import type { ColmeiaSettings } from "./colmeia-directory.ts";
import { internalRoutes } from "./internal.ts";
import { engineRoutes } from "./engine-routes.ts";
import { identityIssuerFor } from "./identity.ts";
import { identityKeysRoutes } from "./identity-keys.ts";
import { body, idParam } from "./http.ts";
import { agentSkillBody, agentSkillFile, myCompany } from "./me.ts";
import { noFeatureFlags, withoutFeatures, type FeatureFlags } from "./feature-flags.ts";
import { myCompanyFonts } from "./company-fonts.ts";
import { myAgents } from "./agents.ts";
import { myEmailNotifications, updateEmailChoices, type Notifier } from "./notifications.ts";
import type { PhoneNotices } from "./phone-notices.ts";
import { keepPhoneWidget, myPhoneWidgets, removePhoneWidget, type PhoneWidgetsDeps } from "./phone-widgets.ts";
import { mySkillBody, mySkillFile } from "./policies.ts";
import type { WidgetPhones } from "./widget-phones.ts";
import type { LlmTraces } from "./llm-traces.ts";
import { proxyRoutes } from "./proxy.ts";
import { whatsappRoutes } from "./whatsapp-routes.ts";
import { guardedFetch } from "./guarded-fetch.ts";
import type { ManagedCallDeps } from "./managed-connector-calls.ts";
import { managedFetch } from "./managed-mcp.ts";
import { privateAddress, systemLookup, type KeyCheckDeps } from "./upstream.ts";
import { askForConnector } from "./connector-requests.ts";
import type { MeetingLookupTurns } from "./meeting-requests.ts";

export const orgApiPrefix = "/org/api";
export const orgInternalPrefix = "/org/internal";
export const orgProxyPrefix = "/org/v1";
export const orgAgentsPrefix = "/org/agents";
export const orgSkillPublishPrefix = "/org/skill-publish";
export const orgResponsesPrefix = "/org/responses";
export const orgWhatsappPrefix = "/org/whatsapp";
export const maxOrgRequestBytes = 1_000_000;

export type OrgAppDeps = OrgAuthDeps & {
  serviceVerifier: DeviceCallVerifier;
  companyName: string;
  secretKey: Buffer;
  internalUrl?: string | null;
  publicUrl?: string | null;
  colmeiaApiKey?: string | null;
  colmeia?: ColmeiaSettings | null;
  upstream?: Partial<KeyCheckDeps>;
  devices: DeviceInventory;
  notifier?: Notifier | null;
  phoneNotices?: PhoneNotices | null;
  traces?: LlmTraces | null;
  featureFlags?: FeatureFlags;
  widgetPhones?: WidgetPhones | null;
  phoneApp?: string | null;
  onPhoneWidget?: () => void;
  agentVoice?: { apiKey: string; mint: LiveTokenMinter } | null;
  onDirectMessage?: () => void;
  agentTurns?: AgentTurns;
  meetingTurns?: MeetingLookupTurns | null;
  responsesWaitMs?: number;
  computerChoices?: AgentComputerChoices;
  now?: () => number;
};

const tooLarge = (c: Context) => c.json({ error: "invalid" }, 413);

export function createOrgApp(deps: OrgAppDeps): Hono<OrgEnv> {
  const company = { name: deps.companyName, domains: deps.allowedDomains };
  const flags = deps.featureFlags ?? noFeatureFlags;
  const featureFlags = deps.agentVoice ? flags : withoutFeatures(flags, ["agent-voice"]);
  const app = new Hono<OrgEnv>();
  app.get("/org/health", (c) => c.json({ ok: true }));
  const identity = identityIssuerFor({
    secretKey: deps.secretKey,
    publicUrl: deps.publicUrl ?? null,
    internalUrl: deps.internalUrl ?? null,
    ...(deps.now ? { now: deps.now } : {}),
  });
  app.route("/", identityKeysRoutes(identity));
  const requestLimit = bodyLimit({ maxSize: maxOrgRequestBytes, onError: tooLarge });
  const chatUploadLimit = bodyLimit({ maxSize: maxCompanyChatUploadBytes, onError: tooLarge });
  const skillPackageLimit = bodyLimit({ maxSize: maxCompanySkillPackageRequestBytes, onError: tooLarge });
  const outputUploadLimit = bodyLimit({ maxSize: maxAgentOutputUploadBytes + 4096, onError: tooLarge });
  const skillPackages = `${orgApiPrefix}${companySkillPackagesPath}`;
  app.use(`${orgApiPrefix}/*`, (c, next) => {
    if (c.req.path === `${orgApiPrefix}/engine/chats`) return chatUploadLimit(c, next);
    if (c.req.path === `${orgApiPrefix}${agentInputFilesPath}` && c.req.method === "POST") {
      return outputUploadLimit(c, next);
    }
    if (c.req.path === skillPackages || c.req.path.startsWith(`${skillPackages}/`)) return skillPackageLimit(c, next);
    return requestLimit(c, next);
  });
  app.use(`${orgApiPrefix}/*`, orgDeviceAuth(deps));
  app.get(`${orgApiPrefix}/me`, async (c) =>
    c.json(await myCompany(deps.sql, c.get("caller"), company, deps.now, featureFlags)),
  );
  const mailAvailable = Boolean(deps.notifier);
  app.use(`${orgApiPrefix}/me/notifications`, requirePerson);
  app.use(`${orgApiPrefix}/me/connector-requests`, requirePerson);
  app.use(`${orgApiPrefix}/me/agents`, requirePerson);
  app.get(`${orgApiPrefix}/me/agents`, async (c) =>
    c.json({ agents: await myAgents(deps.sql, c.get("caller").email, deps.now) }),
  );
  app.get(`${orgApiPrefix}/me/notifications`, async (c) =>
    c.json(await myEmailNotifications(deps.sql, c.get("caller"), mailAvailable)),
  );
  app.put(`${orgApiPrefix}/me/notifications`, async (c) => {
    const caller = c.get("caller");
    await updateEmailChoices(deps.sql, caller.personId, await body(c, EmailNotificationsUpdate));
    return c.json(await myEmailNotifications(deps.sql, caller, mailAvailable));
  });
  app.post(`${orgApiPrefix}/me/connector-requests`, async (c) => {
    const input = await body(c, AskCompanyConnectorBody);
    const { request, created } = await askForConnector(deps.sql, c.get("caller").personId, input);
    return c.json(request, created ? 201 : 200);
  });
  app.get(`${orgApiPrefix}/me/fonts`, async (c) => {
    const caller = c.get("caller");
    if (caller.agentId) return c.json({ fonts: [] });
    const groups = await groupsOf(deps.sql, caller.personId);
    return c.json({
      fonts: await myCompanyFonts(
        deps.sql,
        groups.map((group) => group.id),
      ),
    });
  });
  app.get(`${orgApiPrefix}/me/skills/:id`, async (c) => {
    const caller = c.get("caller");
    if (caller.agentId) return c.json(await agentSkillBody(deps.sql, caller, idParam(c)));
    const groups = await groupsOf(deps.sql, caller.personId);
    return c.json(
      await mySkillBody(
        deps.sql,
        idParam(c),
        groups.map((group) => group.id),
      ),
    );
  });
  app.get(`${orgApiPrefix}/me/skills/:id/files/:sha256`, async (c) => {
    const digest = CompanySkillFileDigest.safeParse(c.req.param("sha256"));
    if (!digest.success) throw new OrgFailure("not_found", 404);
    const caller = c.get("caller");
    const bytes = caller.agentId
      ? await agentSkillFile(deps.sql, caller, idParam(c), digest.data)
      : await mySkillFile(
          deps.sql,
          idParam(c),
          digest.data,
          (await groupsOf(deps.sql, caller.personId)).map((group) => group.id),
        );
    return c.body(new Uint8Array(bytes), 200, {
      "content-type": "application/octet-stream",
      "content-disposition": "attachment",
      "cache-control": "no-store",
    });
  });
  app.post(`${orgApiPrefix}${agentInputFilesPath}`, async (c) => {
    const caller = c.get("caller");
    if (!caller.agentId) throw new OrgFailure("not_found", 404);
    const upload = await body(c, AgentOutputFileUpload);
    return c.json(
      await saveAgentOutputFile(deps.sql, caller.agentId, upload, new Date(deps.now?.() ?? Date.now())),
      201,
    );
  });
  app.get(`${orgApiPrefix}${agentInputFilesPath}/:id`, async (c) => {
    const caller = c.get("caller");
    if (!caller.agentId) throw new OrgFailure("not_found", 404);
    const file = await agentInputFile(deps.sql, caller.agentId, idParam(c));
    if (!file) throw new OrgFailure("not_found", 404);
    return c.body(new Uint8Array(file.bytes), 200, {
      "content-type": "application/octet-stream",
      "content-disposition": "attachment",
      "cache-control": "no-store",
    });
  });
  const lookup = deps.upstream?.lookup ?? systemLookup;
  const upstream: KeyCheckDeps = {
    fetch: deps.upstream?.fetch ?? fetch,
    customFetch:
      deps.upstream?.customFetch ?? deps.upstream?.fetch ?? guardedFetch({ lookup, refused: privateAddress }),
    lookup,
  };
  const connectorCalls: ManagedCallDeps = {
    sql: deps.sql,
    secretKey: deps.secretKey,
    identity,
    lookup: upstream.lookup,
    ...(deps.upstream?.fetch ? { apiFetch: deps.upstream.fetch } : {}),
  };
  const widgets: PhoneWidgetsDeps = {
    sql: deps.sql,
    calls: connectorCalls,
    featureFlags,
    phones: deps.widgetPhones ?? null,
    app: deps.phoneApp ?? null,
    ...(deps.onPhoneWidget ? { onKept: deps.onPhoneWidget } : {}),
  };
  app.get(`${orgApiPrefix}${myPhoneWidgetsPath}`, async (c) => c.json(await myPhoneWidgets(widgets, c.get("caller"))));
  app.post(`${orgApiPrefix}${myPhoneWidgetsPath}`, async (c) =>
    c.json(await keepPhoneWidget(widgets, c.get("caller"), await body(c, KeepPhoneWidgetBody))),
  );
  app.delete(`${orgApiPrefix}${myPhoneWidgetsPath}/:id`, async (c) => {
    await removePhoneWidget(widgets, c.get("caller"), idParam(c));
    return c.body(null, 204);
  });
  app.route(
    `${orgApiPrefix}/admin`,
    adminRoutes({
      sql: deps.sql,
      fixedAdmins: deps.fixedAdmins,
      company,
      secretKey: deps.secretKey,
      upstream,
      devices: deps.devices,
      identity,
      agentsDomain: deps.agentsDomain ?? null,
      allowedDomains: deps.allowedDomains,
      publicUrl: deps.publicUrl ?? null,
      webhookFetch: deps.upstream?.fetch ?? managedFetch(lookup),
      traced: Boolean(deps.traces),
      ...(deps.computerChoices ? { computerChoices: deps.computerChoices } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  app.route(
    `${orgApiPrefix}/me/agents/:id`,
    agentTeamRoutes({
      sql: deps.sql,
      agentsDomain: deps.agentsDomain ?? null,
      allowedDomains: deps.allowedDomains,
      secretKey: deps.secretKey,
      publicUrl: deps.publicUrl ?? null,
      slackFetch: upstream.fetch,
      webhookFetch: deps.upstream?.fetch ?? managedFetch(lookup),
      lookup,
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  app.route(
    `${orgApiPrefix}/engine`,
    engineRoutes({
      sql: deps.sql,
      internalUrl: deps.internalUrl ?? null,
      publicUrl: deps.publicUrl ?? null,
      identity,
      secretKey: deps.secretKey,
      lookup: upstream.lookup,
      traces: deps.traces ?? null,
      featureFlags,
      agentVoice: deps.agentVoice ?? null,
      ...(deps.upstream?.fetch ? { fetch: deps.upstream.fetch } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  app.route(
    orgInternalPrefix,
    internalRoutes({
      sql: deps.sql,
      serviceVerifier: deps.serviceVerifier,
      notifier: deps.notifier ?? null,
      phoneNotices: deps.phoneNotices ?? null,
      meetingTurns: deps.meetingTurns ?? null,
      connectorCalls,
    }),
  );
  app.use(`${orgInternalPrefix}/colmeia/*`, requestLimit);
  app.route(
    `${orgInternalPrefix}/colmeia`,
    colmeiaRoutes({
      sql: deps.sql,
      apiKey: deps.colmeiaApiKey ?? null,
      directoryKey: deps.colmeia?.directoryKey ?? null,
      groupPrefix: deps.colmeia?.groupPrefix ?? "",
    }),
  );
  app.route(orgSkillPublishPrefix, skillPublishRoutes({ sql: deps.sql, ...(deps.now ? { now: deps.now } : {}) }));
  app.route(
    orgAgentsPrefix,
    agentApiRoutes({
      sql: deps.sql,
      ...(deps.onDirectMessage ? { onMessage: deps.onDirectMessage } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  app.route(
    orgResponsesPrefix,
    agentResponsesRoutes({
      sql: deps.sql,
      ...(deps.agentTurns ? { turns: deps.agentTurns } : {}),
      fileFetch: upstream.customFetch ?? upstream.fetch,
      ...(deps.onDirectMessage ? { onMessage: deps.onDirectMessage } : {}),
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.responsesWaitMs !== undefined ? { waitMs: deps.responsesWaitMs } : {}),
    }),
  );
  app.route(
    orgWhatsappPrefix,
    whatsappRoutes({
      sql: deps.sql,
      secretKey: deps.secretKey,
      ...(deps.onDirectMessage ? { onMessage: deps.onDirectMessage } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  app.route(
    orgProxyPrefix,
    proxyRoutes({
      sql: deps.sql,
      secretKey: deps.secretKey,
      upstream,
      company,
      notifier: deps.notifier ?? null,
      traces: deps.traces ?? null,
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((error, c) => {
    if (error instanceof OrgFailure) return c.json({ error: error.code }, error.status);
    return c.json({ error: "invalid" }, 500);
  });
  return app;
}
