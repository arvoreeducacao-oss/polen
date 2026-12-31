import { z } from "zod";
import { McpCallResult, ToolUi } from "./mcp-apps.ts";
import { ToolImage, maxToolResultImages } from "./tool-images.ts";
import { CompanyTaskModels } from "./auto-model.ts";
import { MediaPrice } from "./media.ts";
import { maxArchiveBytes, maxSkillFiles } from "./personalize.ts";

export const OrgId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
export type OrgId = z.infer<typeof OrgId>;

export const Micros = z.number().int().nonnegative();
export const OrgMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export type OrgMonth = z.infer<typeof OrgMonth>;
export const OrgDay = z.iso.date();
export const OrgInstant = z.iso.datetime({ offset: true });
export const OrgVersion = z.string().min(1).max(64);

export const maxCompanyKeyLength = 4096;
export const maxCompanyNameLength = 120;
export const maxCompanySkillBytes = 64 * 1024;
export const maxCompanySkillPackageRequestBytes = maxArchiveBytes + 1024 * 1024;
export const companySkillPackagesPath = "/admin/skill-packages";
export const maxCompanyChatUploadBytes = 2 * 1024 * 1024;
export const maxCompanyPageSize = 100;
export const companyWarningPercent = 80;
export const companyProxyTokenHours = 12;

const Name = z.string().trim().min(1).max(maxCompanyNameLength);

export const CompanyAudience = z.discriminatedUnion("everyone", [
  z.object({ everyone: z.literal(true) }).strict(),
  z.object({ everyone: z.literal(false), groupIds: z.array(OrgId).max(200) }).strict(),
]);
export type CompanyAudience = z.infer<typeof CompanyAudience>;

export const companyProviders = ["anthropic", "openai", "google", "mistral", "openrouter", "vercel", "custom"] as const;
export const CompanyProvider = z.enum(companyProviders);
export type CompanyProvider = z.infer<typeof CompanyProvider>;

export const companyFeatures = ["agent-voice", "phone-widgets"] as const;
export const CompanyFeature = z.enum(companyFeatures);
export type CompanyFeature = z.infer<typeof CompanyFeature>;

export function companyHasFeature(company: { features?: readonly string[] | undefined }, feature: CompanyFeature) {
  return company.features?.includes(feature) ?? false;
}

export const companyEngines = ["chat", "claude_code", "codex"] as const;
export const CompanyEngine = z.enum(companyEngines);
export type CompanyEngine = z.infer<typeof CompanyEngine>;

export const companyCodeAgents = ["moss", "claude_code", "codex"] as const;
export const CompanyCodeAgent = z.enum(companyCodeAgents);
export type CompanyCodeAgent = z.infer<typeof CompanyCodeAgent>;

export const CompanyModelSource = z.enum(["company", "plan", "own_key", "local"]);
export type CompanyModelSource = z.infer<typeof CompanyModelSource>;

export const CompanyRole = z.enum(["admin", "member"]);
export type CompanyRole = z.infer<typeof CompanyRole>;

export const CompanyPersonRef = z.object({
  id: OrgId,
  name: z.string().nullable(),
  email: z.email(),
});
export type CompanyPersonRef = z.infer<typeof CompanyPersonRef>;

const NamedRef = z.object({ id: OrgId, name: z.string().nullable() });

export const maxMicrosPerMillion = 1_000_000_000;

export const CompanyModelPrice = z
  .object({
    inputMicrosPerMillion: Micros.max(maxMicrosPerMillion),
    outputMicrosPerMillion: Micros.max(maxMicrosPerMillion),
  })
  .strict();
export type CompanyModelPrice = z.infer<typeof CompanyModelPrice>;

export const maxCompanyModelRates = 10;

export const CompanyModelRate = z.object({
  fromPromptTokens: z.number().int().nonnegative(),
  inputMicrosPerMillion: Micros.max(maxMicrosPerMillion),
  outputMicrosPerMillion: Micros.max(maxMicrosPerMillion),
  cacheReadMicrosPerMillion: Micros.max(maxMicrosPerMillion).nullable(),
  cacheWriteMicrosPerMillion: Micros.max(maxMicrosPerMillion).nullable(),
});
export type CompanyModelRate = z.infer<typeof CompanyModelRate>;

export const companyModelKinds = ["chat", "embedding", "image", "batch", "other"] as const;
export const CompanyModelKind = z.enum(companyModelKinds);
export type CompanyModelKind = z.infer<typeof CompanyModelKind>;

export const CompanyModel = z.object({
  id: z.string().min(1).max(200),
  label: z.string(),
  kind: CompanyModelKind.optional(),
  owner: z.string().min(1).max(100).optional(),
  price: CompanyModelPrice.nullable().optional(),
  tiered: z.boolean().optional(),
  rates: z.array(CompanyModelRate).min(1).max(maxCompanyModelRates).optional(),
  contextTokens: z.number().int().positive().nullable().optional(),
});
export type CompanyModel = z.infer<typeof CompanyModel>;

export const agentMinContextTokens = 200_000;

export function fitsAnAgent(model: { contextTokens?: number | null | undefined }): boolean {
  return (
    model.contextTokens === null || model.contextTokens === undefined || model.contextTokens >= agentMinContextTokens
  );
}

export function guessModelKind(modelId: string): CompanyModelKind {
  if (/-batch$/i.test(modelId)) return "batch";
  if (/embed/i.test(modelId)) return "embedding";
  if (/(image|imagen|dall-e|flux|stable-diffusion|video|veo|sora)/i.test(modelId)) return "image";
  if (/(tts|whisper|transcribe|speech|audio|realtime|rerank|moderation)/i.test(modelId)) return "other";
  return "chat";
}

export function companyModelKind(model: { id: string; kind?: CompanyModelKind | undefined }): CompanyModelKind {
  return model.kind ?? guessModelKind(model.id);
}

export function companyModelOwner(model: { id: string; owner?: string | undefined }, provider: string): string {
  if (model.owner) return model.owner;
  const slash = model.id.indexOf("/");
  return slash > 0 ? model.id.slice(0, slash) : provider;
}

export const CompanyErrorCode = z.enum([
  "invalid",
  "signed_out",
  "device_revoked",
  "forbidden",
  "not_found",
  "conflict",
  "unavailable",
  "no_company",
  "last_admin",
  "fixed_admin",
  "own_access",
  "name_taken",
  "not_removable",
  "expired",
  "price_required",
  "already_allowed",
  "package_unreadable",
  "package_too_large",
  "package_no_skill",
  "package_many_skills",
  "package_bad_frontmatter",
  "package_has_scripts",
  "skill_too_long",
  "tool_not_allowed",
  "resource_not_allowed",
  "person_signs_in",
  "slack_bot_token_refused",
  "slack_app_token_refused",
  "slug_taken",
  "channel_taken",
  "agent_paused",
  "agent_over_cap",
  "rate_limited",
  "key_limit",
  "disk_cannot_shrink",
  "skill_managed",
  "too_many_widgets",
]);
export type CompanyErrorCode = z.infer<typeof CompanyErrorCode>;

export const CompanyPolicies = z
  .object({
    bring: z.object({ ownPlans: z.boolean(), ownApiKeys: z.boolean(), localModels: z.boolean() }).strict(),
    privacy: z
      .object({
        incognito: z.boolean(),
        chatRetentionDays: z.number().int().min(1).max(3650).nullable(),
        exportAll: z.boolean(),
        offlineChats: z.boolean().default(true),
      })
      .strict(),
    code: z
      .object({
        where: z.object({ computer: z.boolean(), cloud: z.boolean() }).strict(),
        agents: z.array(CompanyCodeAgent).max(companyCodeAgents.length),
        browser: z.boolean().optional(),
        userBrowser: z.boolean().optional(),
      })
      .strict(),
    alwaysAsk: z.object({ publishCode: z.boolean(), sendMessages: z.boolean(), runCommands: z.boolean() }).strict(),
  })
  .strict();
export type CompanyPolicies = z.infer<typeof CompanyPolicies>;

export const defaultCompanyPolicies: CompanyPolicies = {
  bring: { ownPlans: true, ownApiKeys: false, localModels: true },
  privacy: { incognito: true, chatRetentionDays: 365, exportAll: true, offlineChats: true },
  code: { where: { computer: true, cloud: true }, agents: ["moss", "claude_code", "codex"] },
  alwaysAsk: { publishCode: false, sendMessages: false, runCommands: false },
};

export function companyAllowsBrowser(policies: CompanyPolicies): boolean {
  return policies.code.browser !== false;
}

export function companyAllowsUserBrowser(policies: CompanyPolicies): boolean {
  return companyAllowsBrowser(policies) && policies.code.userBrowser !== false;
}

export function storedCompanyPolicies(policies: CompanyPolicies): CompanyPolicies {
  const { browser, userBrowser, ...code } = policies.code;
  return {
    ...policies,
    code: {
      ...code,
      ...(browser === false ? { browser } : {}),
      ...(userBrowser === false ? { userBrowser } : {}),
    },
  };
}

export const CompanyConnectorWrites = z.enum(["ask", "allowed", "never"]);
export type CompanyConnectorWrites = z.infer<typeof CompanyConnectorWrites>;
export const CompanyCustomConnectors = z.enum(["allowed", "blocked"]);
export type CompanyCustomConnectors = z.infer<typeof CompanyCustomConnectors>;

export const CompanyConnectorIdentity = z.enum(["person", "polen", "shared"]);
export type CompanyConnectorIdentity = z.infer<typeof CompanyConnectorIdentity>;

export const maxManagedConnectorTools = 300;
export const ManagedConnectorToolName = z.string().min(1).max(200);

export const ManagedConnectorTool = z
  .object({
    name: ManagedConnectorToolName,
    title: z.string().max(200).nullable(),
    readOnly: z.boolean(),
    destructive: z.boolean(),
  })
  .strict();
export type ManagedConnectorTool = z.infer<typeof ManagedConnectorTool>;

export const ManagedConnectorToolKind = z.enum(["read", "write"]);
export type ManagedConnectorToolKind = z.infer<typeof ManagedConnectorToolKind>;

export const ManagedConnectorPendingTool = z
  .object({
    name: ManagedConnectorToolName,
    title: z.string().max(200).nullable(),
    readOnly: z.boolean(),
    destructive: z.boolean(),
    reviewed: z
      .object({ kind: ManagedConnectorToolKind, readOnly: z.boolean(), destructive: z.boolean() })
      .strict()
      .nullable(),
  })
  .strict();
export type ManagedConnectorPendingTool = z.infer<typeof ManagedConnectorPendingTool>;

export const MyManagedConnector = z.object({
  id: z.string().min(1).max(64),
  name: z.string(),
  url: z.string().nullable(),
  catalogId: z.string().nullable(),
  identity: CompanyConnectorIdentity,
  tools: z.record(ManagedConnectorToolName, CompanyConnectorWrites),
  toolsKnown: z.array(z.object({ name: ManagedConnectorToolName, readOnly: z.boolean() })).optional(),
  oauthClientId: z.string().min(1).max(200).optional(),
  feedsWidgets: z.boolean().optional(),
});
export type MyManagedConnector = z.infer<typeof MyManagedConnector>;

export const CompanyLimitState = z.enum(["ok", "warning", "blocked"]);
export type CompanyLimitState = z.infer<typeof CompanyLimitState>;

export const MyCompany = z.object({
  version: OrgVersion,
  company: z.object({ name: z.string(), timeZone: z.string(), domains: z.array(z.string()) }),
  person: CompanyPersonRef.extend({ role: CompanyRole, groups: z.array(z.object({ id: OrgId, name: z.string() })) }),
  connections: z.array(
    z.object({
      id: OrgId,
      provider: CompanyProvider,
      label: z.string(),
      models: z.array(CompanyModel.extend({ costly: z.boolean() })),
      engines: z.array(CompanyEngine),
    }),
  ),
  media: z
    .array(z.object({ connectionId: OrgId, models: z.array(z.string().min(1).max(200)).min(1).max(100) }))
    .optional(),
  limit: z.object({
    spentMicros: Micros,
    limitMicros: Micros.nullable(),
    warnAtPercent: z.number().int().min(1).max(100),
    state: CompanyLimitState,
    resetsAt: OrgInstant,
    source: z.enum(["person", "group", "default"]),
    groupId: OrgId.nullable(),
  }),
  policies: CompanyPolicies,
  connectors: z.object({
    allowed: z.array(
      z.object({ id: z.string(), writes: CompanyConnectorWrites, url: z.string().nullable().optional() }),
    ),
    custom: CompanyCustomConnectors,
    managed: z.array(MyManagedConnector).optional(),
  }),
  skills: z.array(
    z.object({
      id: OrgId,
      name: z.string(),
      description: z.string().max(500).default(""),
      mode: z.enum(["always", "optional"]),
      version: z.number().int().min(1).default(1),
    }),
  ),
  ownSkills: z.boolean(),
  aiTasks: CompanyTaskModels.optional(),
  agentModel: z.object({ connectionId: OrgId, modelId: z.string() }).nullable().optional(),
  autonomous: z.boolean().optional(),
  features: z.array(z.string().max(100)).max(100).optional(),
});
export type MyCompany = z.infer<typeof MyCompany>;

export const CompanySkillFileDigest = z.string().regex(/^[0-9a-f]{64}$/);

export const CompanySkillFile = z.object({
  path: z.string().min(1).max(500),
  size: z.number().int().nonnegative(),
  sha256: CompanySkillFileDigest,
});
export type CompanySkillFile = z.infer<typeof CompanySkillFile>;

const CompanySkillFiles = z.array(CompanySkillFile).max(maxSkillFiles).default([]);

export const CompanySkillBody = z.object({
  id: OrgId,
  name: z.string(),
  body: z.string(),
  version: z.number().int().min(1).default(1),
  files: CompanySkillFiles,
});
export type CompanySkillBody = z.infer<typeof CompanySkillBody>;

const PageQuery = {
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(maxCompanyPageSize).optional(),
};

export const CompanyPeopleQuery = z.object({
  query: z.string().max(200).optional(),
  groupId: OrgId.optional(),
  role: CompanyRole.optional(),
  ...PageQuery,
});

export const CompanyPersonAccess = z.enum(["active", "removed"]);
export type CompanyPersonAccess = z.infer<typeof CompanyPersonAccess>;

export const CompanyPersonRow = CompanyPersonRef.extend({
  groups: z.array(z.object({ id: OrgId, name: z.string() })),
  role: CompanyRole,
  fixedAdmin: z.boolean(),
  access: CompanyPersonAccess,
  monthSpendMicros: Micros,
  limitShare: z.number().nonnegative().nullable(),
  lastActiveAt: OrgInstant.nullable(),
  manager: NamedRef.nullable(),
});
export type CompanyPersonRow = z.infer<typeof CompanyPersonRow>;

export const CompanyPeoplePage = z.object({
  people: z.array(CompanyPersonRow),
  total: z.number().int().nonnegative(),
  nextCursor: z.string().nullable(),
});
export type CompanyPeoplePage = z.infer<typeof CompanyPeoplePage>;

export const UpdateCompanyPersonBody = z
  .object({ role: CompanyRole.optional(), managerId: OrgId.nullable().optional() })
  .strict()
  .refine((value) => value.role !== undefined || value.managerId !== undefined);

export const UpdateCompanyPersonAccessBody = z.object({ access: CompanyPersonAccess }).strict();

export const CompanyDirectory = z.object({
  source: z.literal("sign_in"),
  people: z.number().int().nonnegative(),
  groups: z.number().int().nonnegative(),
});
export type CompanyDirectory = z.infer<typeof CompanyDirectory>;

export const CompanyGroup = z.object({
  id: OrgId,
  name: z.string(),
  members: z.number().int().nonnegative(),
  monthSpendMicros: Micros,
});
export type CompanyGroup = z.infer<typeof CompanyGroup>;

export const CompanyGroupBody = z.object({ name: Name }).strict();
export const CompanyGroupMembersBody = z
  .object({ add: z.array(OrgId).max(500), remove: z.array(OrgId).max(500) })
  .strict();

export const CompanyConnectionFailure = z.object({
  reason: z.enum(["key_refused", "quota", "unreachable", "unknown"]),
  at: OrgInstant,
});

export const CompanyConnection = z.object({
  id: OrgId,
  provider: CompanyProvider,
  label: z.string(),
  baseUrl: z.url().nullable(),
  addedAt: OrgInstant,
  addedBy: NamedRef.nullable(),
  keyReplacedAt: OrgInstant.nullable(),
  audience: CompanyAudience,
  models: z.array(CompanyModel),
  monthSpendMicros: Micros,
  status: z.enum(["working", "failing"]),
  failure: CompanyConnectionFailure.nullable(),
});
export type CompanyConnection = z.infer<typeof CompanyConnection>;

const CompanyKey = z.string().trim().min(8).max(maxCompanyKeyLength);
const CompanyBaseUrl = z.url({ protocol: /^https$/ }).max(500);

function baseUrlMatchesProvider(value: { provider: CompanyProvider; baseUrl?: string | undefined }): boolean {
  return value.provider === "custom" ? value.baseUrl !== undefined : value.baseUrl === undefined;
}

export const CheckCompanyKeyBody = z
  .object({ provider: CompanyProvider, baseUrl: CompanyBaseUrl.optional(), key: CompanyKey })
  .strict()
  .refine(baseUrlMatchesProvider, { path: ["baseUrl"] });

export const CompanyKeyCheck = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), models: z.array(CompanyModel) }),
  z.object({ ok: z.literal(false), reason: CompanyConnectionFailure.shape.reason }),
]);
export type CompanyKeyCheck = z.infer<typeof CompanyKeyCheck>;

export const CreateCompanyConnectionBody = z
  .object({
    provider: CompanyProvider,
    label: Name.optional(),
    baseUrl: CompanyBaseUrl.optional(),
    key: CompanyKey,
    audience: CompanyAudience,
  })
  .strict()
  .refine(baseUrlMatchesProvider, { path: ["baseUrl"] });

export const UpdateCompanyConnectionBody = z
  .object({ label: Name.optional(), audience: CompanyAudience.optional() })
  .strict();

export const ReplaceCompanyKeyBody = z.object({ key: CompanyKey }).strict();

export const CompanyModelRule = z.object({
  key: z.string().min(1).max(300),
  kind: z.enum(["model", "engine"]),
  provider: CompanyProvider.nullable(),
  connectionId: OrgId.nullable(),
  modelId: z.string().nullable(),
  label: z.string(),
  costly: z.boolean(),
  audience: CompanyAudience,
  price: CompanyModelPrice.nullable(),
  knownPrice: CompanyModelPrice.nullable(),
  modelKind: CompanyModelKind.optional(),
  owner: z.string().nullable().optional(),
  tiered: z.boolean().optional(),
  mediaPrice: MediaPrice.optional(),
});
export type CompanyModelRule = z.infer<typeof CompanyModelRule>;

export const CompanyModelRules = z.object({
  rows: z.array(CompanyModelRule),
  groups: z.array(z.object({ id: OrgId, name: z.string() })),
});
export type CompanyModelRules = z.infer<typeof CompanyModelRules>;

export const UpdateCompanyModelRuleBody = z
  .object({ audience: CompanyAudience.optional(), price: CompanyModelPrice.nullable().optional() })
  .strict()
  .refine((value) => value.audience !== undefined || value.price !== undefined);

export function companyModelRuleKey(connectionId: string, modelId: string): string {
  return `model:${connectionId}:${modelId}`;
}

export const companyEngineRuleKeys = { claude_code: "engine:claude_code", codex: "engine:codex" } as const;

export const CompanyLimitSubject = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("default") }).strict(),
  z.object({ kind: z.literal("group"), id: OrgId }).strict(),
  z.object({ kind: z.literal("person"), id: OrgId }).strict(),
]);
export type CompanyLimitSubject = z.infer<typeof CompanyLimitSubject>;

export const CompanySpendLimit = z.object({
  subject: CompanyLimitSubject,
  name: z.string().nullable(),
  perPersonMicros: Micros.nullable(),
  totalMicros: Micros.nullable(),
  monthSpendMicros: Micros,
});
export type CompanySpendLimit = z.infer<typeof CompanySpendLimit>;

export const CompanySpendLimits = z.object({
  warnAtPercent: z.number().int().min(1).max(100),
  limits: z.array(CompanySpendLimit),
});
export type CompanySpendLimits = z.infer<typeof CompanySpendLimits>;

export const PutCompanySpendLimitBody = z
  .object({ subject: CompanyLimitSubject, perPersonMicros: Micros.nullable(), totalMicros: Micros.nullable() })
  .strict()
  .refine((value) => value.subject.kind === "group" || value.totalMicros === null, { path: ["totalMicros"] });

export const CompanyUsageQuery = z.object({ month: OrgMonth });

export const CompanyUsage = z.object({
  month: OrgMonth,
  spentMicros: Micros,
  limitsMicros: Micros.nullable(),
  reach: z.object({ using: z.number().int().nonnegative(), total: z.number().int().nonnegative() }),
  topModel: z
    .object({ label: z.string(), provider: CompanyProvider.nullable(), share: z.number().min(0).max(1) })
    .nullable(),
  nearLimit: z.number().int().nonnegative(),
  days: z.array(z.object({ day: OrgDay, spentMicros: Micros })),
  groups: z.array(z.object({ id: OrgId, name: z.string(), spentMicros: Micros, limitMicros: Micros.nullable() })),
  people: z.array(
    z.object({ id: OrgId, name: z.string().nullable(), spentMicros: Micros, limitMicros: Micros.nullable() }),
  ),
  incognito: z.object({
    chats: z.number().int().nonnegative(),
    people: z.number().int().nonnegative(),
    spentMicros: Micros,
  }),
});
export type CompanyUsage = z.infer<typeof CompanyUsage>;

export const CompanyChatPlace = z.object({ kind: z.enum(["folder", "repo"]), name: z.string().max(300) });

const ModelLabel = z.object({ label: z.string().max(200), source: CompanyModelSource });

export const CompanyChatEntry = z.object({
  id: OrgId,
  startedAt: OrgInstant,
  at: OrgInstant,
  person: CompanyPersonRef,
  device: z.object({ kind: z.enum(["desktop", "computer"]), name: z.string() }),
  title: z.string().nullable(),
  place: CompanyChatPlace.nullable(),
  messages: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
  engine: CompanyCodeAgent,
  model: ModelLabel.nullable(),
  costMicros: Micros.nullable(),
  incognito: z.boolean(),
  content: z.enum(["kept", "none", "expired"]),
});
export type CompanyChatEntry = z.infer<typeof CompanyChatEntry>;

export const CompanyAuditMessage = z.object({
  id: z.string().min(1).max(100),
  role: z.enum(["user", "assistant"]),
  at: OrgInstant,
  text: z.string().max(200_000),
  steps: z.array(z.object({ kind: z.string().max(50), summary: z.string().max(500) })).max(500),
  files: z.array(z.object({ name: z.string().max(300), size: z.number().int().nonnegative() })).max(100),
  model: ModelLabel.nullable(),
  costMicros: Micros.nullable(),
});
export type CompanyAuditMessage = z.infer<typeof CompanyAuditMessage>;

export const CompanyAuditQuery = z.object({
  query: z.string().max(200).optional(),
  from: OrgInstant.optional(),
  to: OrgInstant.optional(),
  personId: OrgId.optional(),
  incognito: z.enum(["true", "false"]).optional(),
  ...PageQuery,
});

export const CompanyChatPage = z.object({ entries: z.array(CompanyChatEntry), nextCursor: z.string().nullable() });
export type CompanyChatPage = z.infer<typeof CompanyChatPage>;

export const CompanyChatDetail = z.object({ entry: CompanyChatEntry, messages: z.array(CompanyAuditMessage) });
export type CompanyChatDetail = z.infer<typeof CompanyChatDetail>;

export const companyAuditActions = [
  "connection_added",
  "connection_changed",
  "connection_key_replaced",
  "connection_removed",
  "models_changed",
  "limits_changed",
  "policies_changed",
  "connectors_changed",
  "connector_added",
  "skill_published",
  "skill_changed",
  "skill_removed",
  "skill_key_created",
  "skill_key_revoked",
  "group_created",
  "group_renamed",
  "group_removed",
  "group_members_changed",
  "role_changed",
  "access_removed",
  "access_restored",
  "manager_changed",
  "device_removed",
  "chat_viewed",
  "audit_exported",
  "usage_exported",
  "limit_warning",
  "limit_reached",
  "retention_purged",
  "connector_tool_called",
  "connector_resource_read",
  "ai_tasks_changed",
  "connector_tool_reviewed",
  "slack_app_configured",
  "slack_app_removed",
  "agent_created",
  "agent_changed",
  "agent_paused",
  "agent_resumed",
  "agent_members_changed",
  "agent_skills_changed",
  "request_queue_changed",
  "request_queue_imported",
  "agent_channel_changed",
  "agent_api_key_created",
  "agent_api_key_revoked",
  "agent_webhook_changed",
  "agent_whatsapp_changed",
  "agent_computer_changed",
  "agent_drive_folder_changed",
  "phone_widget_kept",
  "phone_widget_removed",
] as const;
export const CompanyAuditAction = z.enum(companyAuditActions);
export type CompanyAuditAction = z.infer<typeof CompanyAuditAction>;

export const CompanyAuditCategory = z.enum(["access", "settings"]);
export type CompanyAuditCategory = z.infer<typeof CompanyAuditCategory>;

export const CompanyAuditEvent = z.object({
  seq: z.number().int().positive(),
  at: OrgInstant,
  category: CompanyAuditCategory,
  actor: z.object({ kind: z.enum(["person", "system"]), id: OrgId.nullable(), name: z.string() }),
  action: CompanyAuditAction,
  object: z.object({ kind: z.string(), id: z.string().nullable(), label: z.string() }),
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  from: z.object({ kind: z.enum(["desktop", "computer", "automatic"]), name: z.string().nullable() }),
});
export type CompanyAuditEvent = z.infer<typeof CompanyAuditEvent>;

export const CompanyEventsQuery = z.object({
  category: CompanyAuditCategory.optional(),
  query: z.string().max(200).optional(),
  from: OrgInstant.optional(),
  to: OrgInstant.optional(),
  actorId: OrgId.optional(),
  ...PageQuery,
});

export const CompanyEventPage = z.object({ events: z.array(CompanyAuditEvent), nextCursor: z.string().nullable() });
export type CompanyEventPage = z.infer<typeof CompanyEventPage>;

export const CompanyPoliciesView = z.object({
  version: OrgVersion,
  people: z.number().int().nonnegative(),
  policies: CompanyPolicies,
});
export type CompanyPoliciesView = z.infer<typeof CompanyPoliciesView>;

export const PutCompanyPoliciesBody = z.object({ version: OrgVersion, policies: CompanyPolicies }).strict();

export const CompanyConnector = z.object({
  id: z.string().min(1).max(64),
  name: z.string(),
  description: z.string(),
  audience: CompanyAudience,
  writes: CompanyConnectorWrites,
  readOnly: z.boolean(),
  url: z.string().nullable().optional(),
});
export type CompanyConnector = z.infer<typeof CompanyConnector>;

export const maxConnectorAddressLength = 300;

export const CompanyConnectorAddress = z
  .url()
  .max(maxConnectorAddressLength)
  .refine((value) => /^https?:$/.test(new URL(value).protocol));

export const AddCompanyConnectorBody = z
  .object({ name: z.string().trim().min(1).max(60), url: CompanyConnectorAddress })
  .strict();
export type AddCompanyConnectorBody = z.infer<typeof AddCompanyConnectorBody>;

export const AskCompanyConnectorBody = AddCompanyConnectorBody;
export type AskCompanyConnectorBody = AddCompanyConnectorBody;

const ManagedConnectorSecret = z.string().trim().min(1).max(maxCompanyKeyLength);
const ManagedConnectorAudienceClaim = z
  .string()
  .trim()
  .min(1)
  .max(maxConnectorAddressLength)
  .regex(/^[\x21-\x7e]+$/);

export const maxAgentAudience = 50;
export const CompanyAgentAudience = z.array(OrgId).max(maxAgentAudience);
export type CompanyAgentAudience = z.infer<typeof CompanyAgentAudience>;

export const maxHttpApiOperations = 30;
export const maxHttpApiOperationNameChars = 40;
export const maxHttpApiOperationDescriptionChars = 300;
export const maxHttpApiPathChars = 300;

const httpApiPlaceholder = /\{([A-Za-z_][A-Za-z0-9_]{0,39})\}/g;
const httpApiBlockedHeaders = new Set([
  "host",
  "content-length",
  "content-type",
  "transfer-encoding",
  "connection",
  "upgrade",
  "te",
  "trailer",
  "cookie",
  "set-cookie",
  "proxy-authorization",
]);

export const HttpApiMethod = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]);
export type HttpApiMethod = z.infer<typeof HttpApiMethod>;

export const HttpApiStanding = z.enum(["read", "write"]);
export type HttpApiStanding = z.infer<typeof HttpApiStanding>;

export function httpApiPathParams(path: string): string[] {
  return [...new Set([...path.matchAll(httpApiPlaceholder)].map((match) => match[1] ?? ""))];
}

const HttpApiPath = z
  .string()
  .max(maxHttpApiPathChars)
  .regex(/^\/[A-Za-z0-9._~!$&'()*+,;=:@%/{}-]*$/)
  .refine((path) => !/\/\.\.?(\/|$)/.test(path.replace(httpApiPlaceholder, "x")) && !path.includes("//"))
  .refine((path) => !/%2e/i.test(path))
  .refine((path) => !/[{}]/.test(path.replace(httpApiPlaceholder, "x")));

export const HttpApiOperation = z
  .object({
    name: z
      .string()
      .max(maxHttpApiOperationNameChars)
      .regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/),
    description: z.string().trim().min(1).max(maxHttpApiOperationDescriptionChars),
    method: HttpApiMethod,
    path: HttpApiPath,
    standing: HttpApiStanding,
  })
  .strict()
  .refine((operation) => operation.standing === "write" || operation.method === "GET" || operation.method === "POST")
  .refine((operation) => !httpApiPathParams(operation.path).some((param) => param === "query" || param === "body"));
export type HttpApiOperation = z.infer<typeof HttpApiOperation>;

const HttpApiSecret = ManagedConnectorSecret.regex(/^[\x21-\x7e][\x20-\x7e]*$/);

const HttpApiHeaderName = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/)
  .refine((name) => !httpApiBlockedHeaders.has(name.toLowerCase()));

export const HttpApiAuthInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(),
  z.object({ kind: z.literal("bearer"), token: HttpApiSecret }).strict(),
  z.object({ kind: z.literal("header"), header: HttpApiHeaderName, value: HttpApiSecret }).strict(),
]);
export type HttpApiAuthInput = z.infer<typeof HttpApiAuthInput>;

export const HttpApiAuthView = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(),
  z.object({ kind: z.literal("bearer") }).strict(),
  z.object({ kind: z.literal("header"), header: HttpApiHeaderName }).strict(),
]);
export type HttpApiAuthView = z.infer<typeof HttpApiAuthView>;

export const HttpApiConfig = z
  .object({
    auth: HttpApiAuthView,
    operations: z.array(HttpApiOperation).min(1).max(maxHttpApiOperations),
  })
  .strict();
export type HttpApiConfig = z.infer<typeof HttpApiConfig>;

const HttpApiBaseUrl = z
  .url({ protocol: /^https$/ })
  .max(maxConnectorAddressLength)
  .refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash;
  });

export const ManagedCompanyConnector = z.object({
  id: z.string().min(1).max(64),
  name: z.string(),
  url: z.string().nullable(),
  catalogId: z.string().nullable(),
  identity: CompanyConnectorIdentity,
  audienceClaim: z.string().nullable(),
  audience: CompanyAudience,
  agentIds: CompanyAgentAudience.optional(),
  kind: z.enum(["mcp", "http_api"]).optional(),
  httpApi: HttpApiConfig.nullable().optional(),
  hasSecret: z.boolean(),
  oauthClientId: z.string().nullish(),
  widgetUrl: z.string().nullish(),
  tools: z.array(ManagedConnectorTool).nullable(),
  toolRules: z.record(ManagedConnectorToolName, CompanyConnectorWrites),
  toolKinds: z.record(ManagedConnectorToolName, ManagedConnectorToolKind).optional(),
  pendingTools: z.array(ManagedConnectorPendingTool).optional(),
  toolsListedAt: OrgInstant.nullable(),
  addedAt: OrgInstant,
});
export type ManagedCompanyConnector = z.infer<typeof ManagedCompanyConnector>;

export const ManagedCompanyConnectors = z.object({ connectors: z.array(ManagedCompanyConnector) });
export type ManagedCompanyConnectors = z.infer<typeof ManagedCompanyConnectors>;

export const ManagedConnectorOAuthClient = z
  .object({
    clientId: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[\x21-\x7e]+$/),
    clientSecret: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .regex(/^[\x21-\x7e]+$/),
  })
  .strict();
export type ManagedConnectorOAuthClient = z.infer<typeof ManagedConnectorOAuthClient>;

export const ManagedConnectorOAuthClientCopy = z.object({ sameAs: z.string().min(1).max(200) }).strict();
export type ManagedConnectorOAuthClientCopy = z.infer<typeof ManagedConnectorOAuthClientCopy>;

export const ManagedConnectorOAuthClientInput = z.union([ManagedConnectorOAuthClient, ManagedConnectorOAuthClientCopy]);
export type ManagedConnectorOAuthClientInput = z.infer<typeof ManagedConnectorOAuthClientInput>;

export const maxSlackTokenLength = 512;

const slackToken = (prefix: string) =>
  z
    .string()
    .trim()
    .min(prefix.length + 1)
    .max(maxSlackTokenLength)
    .refine((value) => value.startsWith(prefix) && /^[\x21-\x7e]+$/.test(value));

export const PutCompanySlackAppBody = z
  .object({ botToken: slackToken("xoxb-"), appToken: slackToken("xapp-") })
  .strict();
export type PutCompanySlackAppBody = z.infer<typeof PutCompanySlackAppBody>;

export const CompanySlackApp = z.object({
  configured: z.boolean(),
  teamId: z.string().nullable(),
  teamName: z.string().nullable(),
  botUserId: z.string().nullable(),
  botName: z.string().nullable(),
  updatedAt: OrgInstant.nullable(),
});
export type CompanySlackApp = z.infer<typeof CompanySlackApp>;

export const AddManagedCompanyConnectorBody = z.discriminatedUnion("source", [
  z
    .object({
      source: z.literal("catalog"),
      catalogId: z.string().min(1).max(60),
      audience: CompanyAudience,
      agentIds: CompanyAgentAudience.optional(),
      identity: z.enum(["person", "shared"]),
      secret: ManagedConnectorSecret.optional(),
      oauthClient: ManagedConnectorOAuthClientInput.optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal("url"),
      name: z.string().trim().min(1).max(60),
      url: CompanyConnectorAddress,
      audience: CompanyAudience,
      agentIds: CompanyAgentAudience.optional(),
      identity: CompanyConnectorIdentity,
      audienceClaim: ManagedConnectorAudienceClaim.optional(),
      secret: ManagedConnectorSecret.optional(),
      oauthClient: ManagedConnectorOAuthClientInput.optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal("http_api"),
      name: z.string().trim().min(1).max(60),
      baseUrl: HttpApiBaseUrl,
      auth: HttpApiAuthInput,
      operations: z
        .array(HttpApiOperation)
        .min(1)
        .max(maxHttpApiOperations)
        .refine((operations) => new Set(operations.map((operation) => operation.name)).size === operations.length),
      agentIds: CompanyAgentAudience.min(1),
    })
    .strict(),
]);
export type AddManagedCompanyConnectorBody = z.infer<typeof AddManagedCompanyConnectorBody>;

export const UpdateManagedCompanyConnectorBody = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    audience: CompanyAudience.optional(),
    agentIds: CompanyAgentAudience.optional(),
    identity: CompanyConnectorIdentity.optional(),
    audienceClaim: ManagedConnectorAudienceClaim.nullable().optional(),
    secret: ManagedConnectorSecret.nullable().optional(),
    oauthClient: ManagedConnectorOAuthClientInput.nullable().optional(),
    widgetUrl: CompanyConnectorAddress.nullable().optional(),
  })
  .strict();
export type UpdateManagedCompanyConnectorBody = z.infer<typeof UpdateManagedCompanyConnectorBody>;

const OAuthFormValue = z.string().min(1).max(4000);

export const ManagedConnectorTokenBody = z.discriminatedUnion("grant_type", [
  z
    .object({
      grant_type: z.literal("authorization_code"),
      code: OAuthFormValue,
      code_verifier: OAuthFormValue,
      redirect_uri: z.url({ protocol: /^https?$/ }).max(2000),
      resource: z
        .url({ protocol: /^https$/ })
        .max(2000)
        .optional(),
    })
    .strict(),
  z
    .object({
      grant_type: z.literal("refresh_token"),
      refresh_token: OAuthFormValue,
      resource: z
        .url({ protocol: /^https$/ })
        .max(2000)
        .optional(),
      scope: z.string().max(4000).optional(),
    })
    .strict(),
]);
export type ManagedConnectorTokenBody = z.infer<typeof ManagedConnectorTokenBody>;

export const PutManagedConnectorToolRuleBody = z.object({ writes: CompanyConnectorWrites }).strict();

export const PutManagedConnectorToolReviewBody = z.object({ kind: ManagedConnectorToolKind }).strict();
export type PutManagedConnectorToolReviewBody = z.infer<typeof PutManagedConnectorToolReviewBody>;

export const ManagedConnectorPendingTools = z.object({ tools: z.array(ManagedConnectorPendingTool) });
export type ManagedConnectorPendingTools = z.infer<typeof ManagedConnectorPendingTools>;

export const ManagedConnectorLiveTool = z.object({
  name: ManagedConnectorToolName,
  title: z.string().max(200).nullable(),
  description: z.string().max(2000),
  inputSchema: z.record(z.string(), z.unknown()),
  readOnly: z.boolean(),
  destructive: z.boolean(),
  writes: CompanyConnectorWrites,
  reviewPending: z.boolean().optional(),
  ui: ToolUi.nullable().optional(),
});
export type ManagedConnectorLiveTool = z.infer<typeof ManagedConnectorLiveTool>;

export const ManagedConnectorLiveTools = z.object({ tools: z.array(ManagedConnectorLiveTool) });
export type ManagedConnectorLiveTools = z.infer<typeof ManagedConnectorLiveTools>;

export const ManagedConnectorWidgetTool = z.object({ reads: z.boolean() });
export type ManagedConnectorWidgetTool = z.infer<typeof ManagedConnectorWidgetTool>;

export const ManagedConnectorCallBody = z
  .object({ tool: ManagedConnectorToolName, arguments: z.record(z.string(), z.unknown()).default({}) })
  .strict();
export type ManagedConnectorCallBody = z.infer<typeof ManagedConnectorCallBody>;

export const ManagedConnectorCallResult = z.object({
  output: z.string(),
  isError: z.boolean(),
  images: z.array(ToolImage).max(maxToolResultImages).optional(),
  result: McpCallResult.optional(),
});
export type ManagedConnectorCallResult = z.infer<typeof ManagedConnectorCallResult>;

export const ManagedConnectorResourceBody = z.object({ uri: z.string().min(1).max(4096) }).strict();
export type ManagedConnectorResourceBody = z.infer<typeof ManagedConnectorResourceBody>;

export const ManagedConnectorResourceResult = z.object({ contents: z.array(z.record(z.string(), z.unknown())) });
export type ManagedConnectorResourceResult = z.infer<typeof ManagedConnectorResourceResult>;

export const identityTokenSeconds = 300;

export const CompanyConnectorRequest = z.object({
  id: OrgId,
  name: z.string(),
  url: z.string(),
  person: CompanyPersonRef,
  createdAt: OrgInstant,
});
export type CompanyConnectorRequest = z.infer<typeof CompanyConnectorRequest>;

export const CompanyConnectorRequests = z.object({ requests: z.array(CompanyConnectorRequest) });
export type CompanyConnectorRequests = z.infer<typeof CompanyConnectorRequests>;

export const AskedCompanyConnector = z.object({ id: OrgId, name: z.string(), url: z.string() });
export type AskedCompanyConnector = z.infer<typeof AskedCompanyConnector>;

export const CompanyConnectors = z.object({
  connectors: z.array(CompanyConnector),
  custom: CompanyCustomConnectors,
  ownSkills: z.boolean(),
});
export type CompanyConnectors = z.infer<typeof CompanyConnectors>;

export const UpdateCompanyConnectorBody = z
  .object({ audience: CompanyAudience.optional(), writes: CompanyConnectorWrites.optional() })
  .strict();

export const UpdateCompanyConnectorSettingsBody = z
  .object({ custom: CompanyCustomConnectors.optional(), ownSkills: z.boolean().optional() })
  .strict();

const SkillMode = z.enum(["always", "optional"]);

export const CompanySkill = z.object({
  id: OrgId,
  name: z.string(),
  description: z.string(),
  mode: SkillMode,
  audience: CompanyAudience,
  publishedAt: OrgInstant,
  publishedBy: NamedRef,
  version: z.number().int().min(1).default(1),
  files: CompanySkillFiles,
  managed: z.boolean().default(false),
});
export type CompanySkill = z.infer<typeof CompanySkill>;

export const skillPublishKeyPattern = /^psk_[A-Za-z0-9_-]{43}$/;
export const maxSkillPublishKeys = 5;

export const SkillPublishKey = z.object({
  id: OrgId,
  name: z.string(),
  prefix: z.string(),
  createdBy: NamedRef,
  createdAt: OrgInstant,
  lastUsedAt: OrgInstant.nullable(),
  revokedAt: OrgInstant.nullable(),
});
export type SkillPublishKey = z.infer<typeof SkillPublishKey>;

export const CreatedSkillPublishKey = SkillPublishKey.extend({ token: z.string().regex(skillPublishKeyPattern) });
export type CreatedSkillPublishKey = z.infer<typeof CreatedSkillPublishKey>;

export const CreateSkillPublishKeyBody = z.object({ name: Name }).strict();

export const PublishedSkillSettings = z.object({ mode: SkillMode.default("optional") }).strict();
export type PublishedSkillSettings = z.infer<typeof PublishedSkillSettings>;

export const PublishedSkill = z.object({
  name: z.string(),
  version: z.number().int().min(1),
  changed: z.boolean(),
});
export type PublishedSkill = z.infer<typeof PublishedSkill>;

const SkillText = z.string().refine((value) => new TextEncoder().encode(value).length <= maxCompanySkillBytes);

export const PublishCompanySkillBody = z
  .object({
    name: Name,
    description: z.string().trim().max(500),
    body: SkillText,
    mode: SkillMode,
    audience: CompanyAudience,
  })
  .strict();

export const UpdateCompanySkillBody = PublishCompanySkillBody.partial().strict();

export const CompanySkillPackageSettings = z
  .object({ name: Name.optional(), mode: SkillMode, audience: CompanyAudience })
  .strict();
export type CompanySkillPackageSettings = z.infer<typeof CompanySkillPackageSettings>;

export const CompanyDevice = z.object({
  id: z.string().min(1).max(200),
  kind: z.enum(["desktop", "phone", "computer"]),
  name: z.string(),
  os: z.string().nullable(),
  person: NamedRef,
  client: z.object({
    kind: z.enum(["desktop", "browser", "web_app", "installed_app", "cloud"]),
    version: z.string().nullable(),
    outdated: z.boolean(),
  }),
  notifications: z.boolean(),
  lastSeenAt: OrgInstant.nullable(),
});
export type CompanyDevice = z.infer<typeof CompanyDevice>;

export const CompanyDevicesQuery = z.object({
  query: z.string().max(200).optional(),
  kind: CompanyDevice.shape.kind.optional(),
  ...PageQuery,
});

export const CompanyDevicePage = z.object({
  counts: z.object({
    desktops: z.number().int().nonnegative(),
    phones: z.number().int().nonnegative(),
    computers: z.number().int().nonnegative(),
  }),
  devices: z.array(CompanyDevice),
  nextCursor: z.string().nullable(),
});
export type CompanyDevicePage = z.infer<typeof CompanyDevicePage>;

export const gatewayDevicesPath = "/gateway/internal/devices";

export const GatewayDevice = z.object({
  id: z.string().min(1).max(200),
  kind: CompanyDevice.shape.kind,
  name: z.string().max(200),
  owner: z.object({ sub: z.string().nullable(), email: z.string().max(320), name: z.string().nullable() }),
  createdAt: OrgInstant.nullable(),
  lastSeenAt: OrgInstant.nullable(),
  notifications: z.boolean(),
  os: z.string().max(40).nullable().optional(),
  client: CompanyDevice.shape.client.shape.kind.optional(),
});
export type GatewayDevice = z.infer<typeof GatewayDevice>;

export const gatewayAccessPath = "/gateway/internal/access";

export const GatewayAccessBody = z
  .object({ sub: z.string().min(1).max(255), email: z.email().max(320), blocked: z.boolean() })
  .strict();
export type GatewayAccessBody = z.infer<typeof GatewayAccessBody>;

export const GatewayDevicePage = z.object({
  devices: z.array(GatewayDevice).max(5000),
  nextCursor: z.string().max(200).nullable(),
});
export type GatewayDevicePage = z.infer<typeof GatewayDevicePage>;

export const CompanyInfo = z.object({ name: z.string(), timeZone: z.string(), domains: z.array(z.string()) });
export type CompanyInfo = z.infer<typeof CompanyInfo>;

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const UpdateCompanyInfoBody = z
  .object({ name: Name.optional(), timeZone: z.string().max(64).refine(isTimeZone).optional() })
  .strict();

export const ProxyTokenBody = z
  .object({
    engine: CompanyEngine,
    connectionId: OrgId,
    sessionId: z.string().min(1).max(100),
    incognitoId: OrgId.optional(),
  })
  .strict();

export const ProxyToken = z.object({
  id: OrgId,
  token: z.string().min(32),
  expiresAt: OrgInstant,
  baseUrl: z.url(),
  family: z.enum(["anthropic", "openai"]),
});
export type ProxyToken = z.infer<typeof ProxyToken>;

export const CompanyChatUpload = z
  .object({
    chatId: z.string().min(1).max(100),
    title: z.string().max(300).nullable(),
    place: CompanyChatPlace.nullable(),
    startedAt: OrgInstant,
    engine: CompanyCodeAgent.default("moss"),
    messages: z.array(CompanyAuditMessage).max(500),
  })
  .strict();
export type CompanyChatUpload = z.infer<typeof CompanyChatUpload>;

export const CompanyChatUploadBody = z.object({ chats: z.array(CompanyChatUpload).min(1).max(50) }).strict();

export const CompanyIncognitoUploadBody = z
  .object({
    sessions: z
      .array(
        z
          .object({
            id: OrgId,
            startedAt: OrgInstant,
            endedAt: OrgInstant,
            messages: z.number().int().nonnegative(),
            engine: CompanyCodeAgent.default("moss"),
            models: z.array(ModelLabel).max(20),
            costMicros: Micros.nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

export const CompanyAccepted = z.object({ accepted: z.number().int().nonnegative() });

export const proxyRefusals = [
  "limit_reached",
  "model_not_allowed",
  "engine_not_allowed",
  "connection_not_allowed",
] as const;
export const ProxyRefusal = z.enum(proxyRefusals);
export type ProxyRefusal = z.infer<typeof ProxyRefusal>;
export const proxyRefusalHeader = "x-polen-refusal";
export const legacyProxyRefusalHeader = "x-moss-refusal";
export const policyVersionHeader = "x-polen-policy-version";

export function proxyFamily(provider: CompanyProvider): "anthropic" | "openai" {
  return provider === "anthropic" ? "anthropic" : "openai";
}

export function canUse(audience: CompanyAudience, groupIds: readonly string[]): boolean {
  if (audience.everyone) return true;
  return audience.groupIds.some((groupId) => groupIds.includes(groupId));
}

export type LimitSources = {
  personMicros: number | null;
  groups: readonly { groupId: string; perPersonMicros: number | null }[];
  defaultMicros: number | null;
};

export type EffectiveLimit = {
  limitMicros: number | null;
  source: "person" | "group" | "default";
  groupId: string | null;
};

export function effectiveLimit(sources: LimitSources): EffectiveLimit {
  if (sources.personMicros !== null) return { limitMicros: sources.personMicros, source: "person", groupId: null };
  let best: { groupId: string; perPersonMicros: number } | null = null;
  for (const group of sources.groups) {
    if (group.perPersonMicros === null) continue;
    if (best === null || group.perPersonMicros > best.perPersonMicros) {
      best = { groupId: group.groupId, perPersonMicros: group.perPersonMicros };
    }
  }
  if (best) return { limitMicros: best.perPersonMicros, source: "group", groupId: best.groupId };
  return { limitMicros: sources.defaultMicros, source: "default", groupId: null };
}

export function limitState(
  spentMicros: number,
  limitMicros: number | null,
  warnAtPercent: number = companyWarningPercent,
): CompanyLimitState {
  if (limitMicros === null) return "ok";
  if (spentMicros >= limitMicros) return "blocked";
  if (spentMicros * 100 >= limitMicros * warnAtPercent) return "warning";
  return "ok";
}

const stateRank: Record<CompanyLimitState, number> = { ok: 0, warning: 1, blocked: 2 };

export function worstLimitState(states: readonly CompanyLimitState[]): CompanyLimitState {
  let worst: CompanyLimitState = "ok";
  for (const state of states) if (stateRank[state] > stateRank[worst]) worst = state;
  return worst;
}

export const CompanyAccount = z.object({
  status: z.enum(["none", "linking", "linked", "failed", "removed"]),
  server: z.url().nullable(),
  defaultServer: z.url().nullable(),
  linking: z.object({ code: z.string(), url: z.url(), expiresAt: OrgInstant }).nullable(),
});
export type CompanyAccount = z.infer<typeof CompanyAccount>;

export const CompanySignInBody = z.object({ server: CompanyBaseUrl.optional() }).strict();

export const CompanyServerMoveBody = z.object({ server: CompanyBaseUrl }).strict();
export type CompanyServerMoveBody = z.infer<typeof CompanyServerMoveBody>;

export const CompanyServerMoveOutcome = z.enum(["moved", "other_site", "unreachable", "not_recognized"]);
export type CompanyServerMoveOutcome = z.infer<typeof CompanyServerMoveOutcome>;

export const CompanyServerMove = z.object({ outcome: CompanyServerMoveOutcome, account: CompanyAccount });
export type CompanyServerMove = z.infer<typeof CompanyServerMove>;

export const maxPersonPictureLength = 2000;
export const PersonPicture = z.url({ protocol: /^https$/ }).max(maxPersonPictureLength);
export type PersonPicture = z.infer<typeof PersonPicture>;

export const DirectoryPerson = z.object({
  id: OrgId,
  email: z.email(),
  sub: z.string().nullable(),
  name: z.string().nullable(),
  picture: PersonPicture.nullable().optional().catch(null),
  active: z.boolean(),
  role: CompanyRole,
  managerId: OrgId.nullable().optional(),
});
export type DirectoryPerson = z.infer<typeof DirectoryPerson>;

export const DirectoryChange = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), person: DirectoryPerson }),
  z.object({ kind: z.literal("group"), group: z.object({ id: OrgId, name: z.string() }) }),
  z.object({ kind: z.literal("group_removed"), groupId: OrgId }),
  z.object({ kind: z.literal("member_added"), groupId: OrgId, personId: OrgId }),
  z.object({ kind: z.literal("member_removed"), groupId: OrgId, personId: OrgId }),
]);
export type DirectoryChange = z.infer<typeof DirectoryChange>;

export const maxDirectoryPage = 1000;

export const maxDirectoryAgents = 500;

export const AgentDriveFolderId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

export const DirectoryAgent = z.object({
  id: OrgId,
  email: z.email().max(320),
  name: z.string().max(200),
  active: z.boolean(),
  configuredBy: OrgId.nullable(),
  driveFolderId: AgentDriveFolderId.nullable().default(null),
});
export type DirectoryAgent = z.infer<typeof DirectoryAgent>;

export const DirectoryAgents = z.object({ agents: z.array(DirectoryAgent).max(maxDirectoryAgents) });
export type DirectoryAgents = z.infer<typeof DirectoryAgents>;

export const DirectoryQuery = z.object({
  after: z.coerce.number().int().nonnegative().default(0),
  limit: z.coerce.number().int().min(1).max(maxDirectoryPage).default(500),
});

export const DirectoryPage = z.object({
  seq: z.number().int().nonnegative(),
  more: z.boolean(),
  changes: z.array(z.intersection(z.object({ seq: z.number().int().positive() }), DirectoryChange)),
});
export type DirectoryPage = z.infer<typeof DirectoryPage>;
