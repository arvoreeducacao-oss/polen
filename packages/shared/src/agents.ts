import { z } from "zod";
import { agentPictureHosts } from "./app-security.ts";
import { AgentDriveFolderId, Micros, OrgId, OrgInstant } from "./org.ts";
import { maxAttachmentBytes } from "./attachments.ts";
import { AgentComputerSpec } from "./agent-computer.ts";
import {
  SlackRequestId,
  SlackTurnStart,
  maxSlackAnswerChars,
  maxSlackRequestChars,
  maxTurnFiles,
} from "./slack-turns.ts";

export const gatewayAgentTurnsPath = "/gateway/internal/agent/turns";
export const agentSubjectPrefix = "agent:";

export const maxAgentInstructionsChars = 32_000;
export const maxAgentDescriptionChars = 500;
export const maxAgentMembers = 100;
export const maxAgentSkills = 50;
export const maxAgentDailyCapMicros = 10_000_000_000;

export const CompanyAgentSlug = z
  .string()
  .trim()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/);
export type CompanyAgentSlug = z.infer<typeof CompanyAgentSlug>;

export const CompanyAgentStatus = z.enum(["active", "paused"]);
export type CompanyAgentStatus = z.infer<typeof CompanyAgentStatus>;

export const CompanyAgentRole = z.enum(["owner", "editor", "operator"]);
export type CompanyAgentRole = z.infer<typeof CompanyAgentRole>;

export function changesAgent(role: CompanyAgentRole | null | undefined): boolean {
  return role === "owner" || role === "editor";
}

export const CompanyAgentMember = z
  .object({ email: z.email().max(320).toLowerCase(), role: CompanyAgentRole })
  .strict();
export type CompanyAgentMember = z.infer<typeof CompanyAgentMember>;

export const CompanyAgentMemberView = z.object({
  email: z.string(),
  role: CompanyAgentRole,
  name: z.string().nullable(),
});
export type CompanyAgentMemberView = z.infer<typeof CompanyAgentMemberView>;

export const CompanyAgentSkill = z.object({ id: OrgId, name: z.string(), description: z.string() });
export type CompanyAgentSkill = z.infer<typeof CompanyAgentSkill>;

const AgentName = z.string().trim().min(1).max(120);
const AgentDescription = z.string().trim().max(maxAgentDescriptionChars);
const AgentInstructions = z.string().max(maxAgentInstructionsChars);
const AgentDailyCap = Micros.max(maxAgentDailyCapMicros);

const AgentGroupIds = z.array(OrgId).max(200);

const AgentModelId = z.string().trim().min(1).max(200);

export const CompanyAgentReads = z.enum(["allowed", "never"]);
export type CompanyAgentReads = z.infer<typeof CompanyAgentReads>;

export const CompanyAgentWrites = z.enum(["allowed", "never"]);
export type CompanyAgentWrites = z.infer<typeof CompanyAgentWrites>;

export const CompanyAgentPolicy = z
  .object({ browser: z.boolean(), commands: z.boolean(), reads: CompanyAgentReads, writes: CompanyAgentWrites })
  .strict();
export type CompanyAgentPolicy = z.infer<typeof CompanyAgentPolicy>;

export const defaultCompanyAgentPolicy: CompanyAgentPolicy = {
  browser: true,
  commands: true,
  reads: "allowed",
  writes: "never",
};

const AgentPolicyChange = CompanyAgentPolicy.partial().strict();

export const maxAgentInputFiles = maxTurnFiles;
export const maxAgentInputFileBytes = maxAttachmentBytes;
export const maxAgentInputTotalBytes = 30 * 1024 * 1024;
export const maxAgentResponsesBodyBytes = 42 * 1024 * 1024;
export const agentInputFilesPath = "/me/agent-files";

export const maxAgentOutputFiles = maxTurnFiles;
export const maxAgentOutputFileBytes = 25 * 1024 * 1024;
export const maxAgentOutputTotalBytes = 30 * 1024 * 1024;
export const maxAgentOutputUploadBytes = Math.ceil((maxAgentOutputFileBytes * 4) / 3) + 64 * 1024;

export const AgentOutputFileUpload = z
  .object({
    turnId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    name: z.string().trim().min(1).max(200),
    mime: z.string().trim().min(1).max(200),
    data: z.string().min(1).max(maxAgentOutputUploadBytes),
  })
  .strict();
export type AgentOutputFileUpload = z.infer<typeof AgentOutputFileUpload>;

export const maxAgentApiKeys = 20;
export const maxAgentSlackChannels = 50;
export const maxAgentMessageMetadataEntries = 20;
export const maxAgentApiThreadKeyChars = 120;
export const agentApiKeyPrefix = "pak_";
export const agentApiKeyPattern = /^pak_[A-Za-z0-9_-]{43}$/;
export const agentWebhookSignatureHeader = "x-polen-signature";
export const agentWebhookTimestampHeader = "x-polen-timestamp";
export const standardWebhookIdHeader = "webhook-id";
export const standardWebhookTimestampHeader = "webhook-timestamp";
export const standardWebhookSignatureHeader = "webhook-signature";
export const agentIdempotencyHeader = "idempotency-key";
export const AgentIdempotencyKey = z.string().min(1).max(200);
export const agentIdempotencyWindowMs = 24 * 60 * 60_000;

export const AgentSlackChannelId = z.string().regex(/^[CG][A-Z0-9]{2,31}$/);
export type AgentSlackChannelId = z.infer<typeof AgentSlackChannelId>;

export const AgentSlackChannelMode = z.enum(["all", "mention"]);
export type AgentSlackChannelMode = z.infer<typeof AgentSlackChannelMode>;

export const AgentSlackChannel = z.object({
  channelId: AgentSlackChannelId,
  name: z.string().nullable(),
  mode: AgentSlackChannelMode,
  enabled: z.boolean(),
});
export type AgentSlackChannel = z.infer<typeof AgentSlackChannel>;

export const AgentSlackChannels = z.object({ channels: z.array(AgentSlackChannel) });
export type AgentSlackChannels = z.infer<typeof AgentSlackChannels>;

export const LinkAgentSlackChannelBody = z
  .object({
    channelId: AgentSlackChannelId,
    mode: AgentSlackChannelMode.default("mention"),
    enabled: z.boolean().default(true),
  })
  .strict();
export type LinkAgentSlackChannelBody = z.infer<typeof LinkAgentSlackChannelBody>;

export const UpdateAgentSlackChannelBody = z
  .object({ mode: AgentSlackChannelMode.optional(), enabled: z.boolean().optional() })
  .strict()
  .refine((change) => change.mode !== undefined || change.enabled !== undefined);
export type UpdateAgentSlackChannelBody = z.infer<typeof UpdateAgentSlackChannelBody>;

export const AgentApiKeyName = z.string().trim().min(1).max(80);

export const AgentApiKey = z.object({
  id: OrgId,
  name: z.string(),
  prefix: z.string(),
  createdBy: z.string().nullable(),
  createdAt: OrgInstant,
  lastUsedAt: OrgInstant.nullable(),
  revokedAt: OrgInstant.nullable(),
});
export type AgentApiKey = z.infer<typeof AgentApiKey>;

export const AgentApiKeys = z.object({ keys: z.array(AgentApiKey) });
export type AgentApiKeys = z.infer<typeof AgentApiKeys>;

export const CreateAgentApiKeyBody = z.object({ name: AgentApiKeyName }).strict();
export type CreateAgentApiKeyBody = z.infer<typeof CreateAgentApiKeyBody>;

export const CreatedAgentApiKey = AgentApiKey.extend({ token: z.string().regex(agentApiKeyPattern) });
export type CreatedAgentApiKey = z.infer<typeof CreatedAgentApiKey>;

export const AgentWebhookEvent = z.enum(["answer.done", "answer.failed"]);
export type AgentWebhookEvent = z.infer<typeof AgentWebhookEvent>;

export const AgentWebhookFormat = z.enum(["standard", "polen"]);
export type AgentWebhookFormat = z.infer<typeof AgentWebhookFormat>;

export const agentWebhookStandardEvents = {
  "answer.done": "response.completed",
  "answer.failed": "response.failed",
} as const satisfies Record<AgentWebhookEvent, string>;

export const maxAgentWebhookUrlChars = 2000;

export const AgentWebhook = z.object({
  url: z.string(),
  events: z.array(AgentWebhookEvent),
  format: AgentWebhookFormat,
  hasSecret: z.boolean(),
  lastDeliveryAt: OrgInstant.nullable(),
  lastStatus: z.string().nullable(),
});
export type AgentWebhook = z.infer<typeof AgentWebhook>;

export const PutAgentWebhookBody = z
  .object({
    url: z
      .string()
      .trim()
      .max(maxAgentWebhookUrlChars)
      .refine((value) => /^https?:\/\//.test(value) && URL.canParse(value)),
    events: z
      .array(AgentWebhookEvent)
      .min(1)
      .max(10)
      .transform((events) => [...new Set(events)]),
    format: AgentWebhookFormat.optional(),
  })
  .strict();
export type PutAgentWebhookBody = z.infer<typeof PutAgentWebhookBody>;

export const CreatedAgentWebhook = AgentWebhook.extend({ secret: z.string().min(32) });
export type CreatedAgentWebhook = z.infer<typeof CreatedAgentWebhook>;

export const AgentWebhookTestResult = z.object({ delivered: z.boolean(), status: z.string() });
export type AgentWebhookTestResult = z.infer<typeof AgentWebhookTestResult>;

export const maxAgentWhatsappSenders = 200;
export const agentWhatsappWebhookPath = "/gateway/whatsapp/webhook";
export const agentWhatsappSignatureHeader = "x-hub-signature-256";
export const agentWhatsappSignaturePattern = /^sha256=[0-9a-f]{64}$/;

export const AgentWhatsappPhoneNumberId = z.string().regex(/^[0-9]{5,24}$/);
export type AgentWhatsappPhoneNumberId = z.infer<typeof AgentWhatsappPhoneNumberId>;

export const AgentWhatsappSender = z.string().regex(/^\+[1-9][0-9]{6,14}$/);
export type AgentWhatsappSender = z.infer<typeof AgentWhatsappSender>;

export const AgentWhatsappSecret = z.string().trim().min(8).max(512);

export const AgentWhatsapp = z.object({
  phoneNumberId: AgentWhatsappPhoneNumberId,
  displayPhone: z.string(),
  hasAccessToken: z.boolean(),
  hasAppSecret: z.boolean(),
  allowedSenders: z.array(AgentWhatsappSender),
  anyone: z.boolean(),
  enabled: z.boolean(),
  lastInboundAt: OrgInstant.nullable(),
  lastError: z.string().nullable(),
  webhookUrl: z.string().nullable(),
  verifyToken: z.string(),
});
export type AgentWhatsapp = z.infer<typeof AgentWhatsapp>;

export const AgentWhatsappAnswer = z.object({ whatsapp: AgentWhatsapp.nullable() });
export type AgentWhatsappAnswer = z.infer<typeof AgentWhatsappAnswer>;

export const PutAgentWhatsappBody = z
  .object({
    phoneNumberId: AgentWhatsappPhoneNumberId,
    displayPhone: z.string().trim().min(1).max(40),
    accessToken: AgentWhatsappSecret.optional(),
    appSecret: AgentWhatsappSecret.optional(),
    allowedSenders: z
      .array(AgentWhatsappSender)
      .max(maxAgentWhatsappSenders)
      .transform((senders) => [...new Set(senders)]),
    anyone: z.boolean().default(false),
    enabled: z.boolean().default(true),
  })
  .strict();
export type PutAgentWhatsappBody = z.infer<typeof PutAgentWhatsappBody>;

export const AgentWhatsappSummary = z.object({
  displayPhone: z.string(),
  enabled: z.boolean(),
  anyone: z.boolean(),
  allowedSenders: z.number().int().min(0),
  lastInboundAt: OrgInstant.nullable(),
  lastError: z.string().nullable(),
});
export type AgentWhatsappSummary = z.infer<typeof AgentWhatsappSummary>;

export const AgentPlaces = z.object({
  slackChannels: z.array(AgentSlackChannel),
  api: z.object({ keys: z.number().int().min(0) }),
  webhook: z
    .object({ url: z.string(), lastStatus: z.string().nullable(), lastDeliveryAt: OrgInstant.nullable() })
    .nullable(),
  whatsapp: AgentWhatsappSummary.nullable(),
});
export type AgentPlaces = z.infer<typeof AgentPlaces>;

export const AgentMessageSource = z.enum(["slack", "api", "whatsapp"]);
export type AgentMessageSource = z.infer<typeof AgentMessageSource>;

export const AgentMessageBody = z
  .object({
    text: z.string().trim().min(1).max(maxSlackRequestChars),
    threadKey: z.string().trim().min(1).max(maxAgentApiThreadKeyChars).optional(),
    metadata: z
      .record(z.string().min(1).max(64), z.string().max(500))
      .optional()
      .refine((metadata) => metadata === undefined || Object.keys(metadata).length <= maxAgentMessageMetadataEntries),
  })
  .strict();
export type AgentMessageBody = z.infer<typeof AgentMessageBody>;

export const AgentMessageAccepted = z.object({ messageId: OrgId, status: z.literal("working") });
export type AgentMessageAccepted = z.infer<typeof AgentMessageAccepted>;

export const AgentMessageState = z.enum(["working", "done", "failed"]);
export type AgentMessageState = z.infer<typeof AgentMessageState>;

export const AgentMessageStatus = z.object({
  status: AgentMessageState,
  answer: z.string().max(maxSlackAnswerChars).optional(),
  errorCode: z.string().max(64).optional(),
});
export type AgentMessageStatus = z.infer<typeof AgentMessageStatus>;

export const AgentWebhookPayload = z.object({
  event: AgentWebhookEvent,
  agent: z.object({ slug: CompanyAgentSlug, name: z.string() }),
  messageId: z.string(),
  source: AgentMessageSource,
  threadKey: z.string().nullable(),
  metadata: z.record(z.string(), z.string()).nullable(),
  answer: z.string().nullable(),
  at: OrgInstant,
});
export type AgentWebhookPayload = z.infer<typeof AgentWebhookPayload>;

export const AgentPicture = z
  .string()
  .max(500)
  .regex(/^https:\/\/[^\s]+$/)
  .refine((value) => URL.canParse(value) && (agentPictureHosts as readonly string[]).includes(new URL(value).hostname));

export const CompanyAgent = z.object({
  id: OrgId,
  slug: CompanyAgentSlug,
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  status: CompanyAgentStatus,
  dailyCapMicros: Micros,
  email: z.email(),
  members: z.array(CompanyAgentMemberView),
  groups: z.array(z.object({ id: OrgId, name: z.string() })),
  skills: z.array(CompanyAgentSkill),
  policy: CompanyAgentPolicy,
  connectionId: OrgId.nullable(),
  modelId: z.string().nullable(),
  picture: z.string().nullable().optional(),
  todaySpendMicros: Micros,
  places: AgentPlaces,
  driveFolderId: AgentDriveFolderId.nullable().optional(),
  createdAt: OrgInstant,
  updatedAt: OrgInstant,
});
export type CompanyAgent = z.infer<typeof CompanyAgent>;

export const CompanyAgents = z.object({ agents: z.array(CompanyAgent) });
export type CompanyAgents = z.infer<typeof CompanyAgents>;

export const MyCompanyAgent = CompanyAgent.extend({ instructions: z.string().nullable(), myRole: CompanyAgentRole });
export type MyCompanyAgent = z.infer<typeof MyCompanyAgent>;

export const MyCompanyAgents = z.object({ agents: z.array(MyCompanyAgent) });
export type MyCompanyAgents = z.infer<typeof MyCompanyAgents>;

export const CreateCompanyAgentBody = z
  .object({
    slug: CompanyAgentSlug,
    name: AgentName,
    description: AgentDescription.default(""),
    instructions: AgentInstructions.default(""),
    dailyCapMicros: AgentDailyCap,
    groupIds: AgentGroupIds.default([]),
    policy: AgentPolicyChange.default({}),
    connectionId: OrgId.nullable().default(null),
    modelId: AgentModelId.nullable().default(null),
  })
  .strict();
export type CreateCompanyAgentBody = z.infer<typeof CreateCompanyAgentBody>;

export const UpdateCompanyAgentBody = z
  .object({
    name: AgentName.optional(),
    description: AgentDescription.optional(),
    instructions: AgentInstructions.optional(),
    dailyCapMicros: AgentDailyCap.optional(),
    status: CompanyAgentStatus.optional(),
    groupIds: AgentGroupIds.optional(),
    policy: AgentPolicyChange.optional(),
    connectionId: OrgId.nullable().optional(),
    modelId: AgentModelId.nullable().optional(),
    picture: AgentPicture.nullable().optional(),
  })
  .strict();
export type UpdateCompanyAgentBody = z.infer<typeof UpdateCompanyAgentBody>;

export const UpdateMyCompanyAgentBody = z
  .object({
    instructions: AgentInstructions.optional(),
    status: CompanyAgentStatus.optional(),
    modelId: AgentModelId.nullable().optional(),
  })
  .strict();
export type UpdateMyCompanyAgentBody = z.infer<typeof UpdateMyCompanyAgentBody>;

export const AgentModelChoice = z.object({ id: z.string(), label: z.string() });
export type AgentModelChoice = z.infer<typeof AgentModelChoice>;

export const AgentModelChoices = z.object({ models: z.array(AgentModelChoice) });
export type AgentModelChoices = z.infer<typeof AgentModelChoices>;

export const CompanyAgentMembersBody = z
  .object({
    put: z.array(CompanyAgentMember).max(maxAgentMembers).default([]),
    remove: z.array(z.email().max(320).toLowerCase()).max(maxAgentMembers).default([]),
  })
  .strict();
export type CompanyAgentMembersBody = z.infer<typeof CompanyAgentMembersBody>;

export const PutCompanyAgentSkillsBody = z.object({ skillIds: z.array(OrgId).max(maxAgentSkills) }).strict();
export type PutCompanyAgentSkillsBody = z.infer<typeof PutCompanyAgentSkillsBody>;

export const PutAgentDriveFolderBody = z.object({ folderId: AgentDriveFolderId.nullable() }).strict();
export type PutAgentDriveFolderBody = z.infer<typeof PutAgentDriveFolderBody>;

export const AgentDriveFolder = z.object({ folderId: AgentDriveFolderId.nullable() });
export type AgentDriveFolder = z.infer<typeof AgentDriveFolder>;

export const AgentTurnStart = SlackTurnStart.omit({ place: true }).strict();
export type AgentTurnStart = z.infer<typeof AgentTurnStart>;

export const AgentPrincipal = z
  .object({
    sub: z.string().regex(/^agent:[A-Za-z0-9_-]{8,64}$/),
    email: z.email().max(320),
    name: AgentName,
  })
  .strict();
export type AgentPrincipal = z.infer<typeof AgentPrincipal>;

export const GatewayAgentTurnBody = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("start"),
      agent: AgentPrincipal,
      turn: AgentTurnStart,
      computer: AgentComputerSpec.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("status"),
      agent: AgentPrincipal,
      requestId: SlackRequestId,
      computer: AgentComputerSpec.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("stop"),
      agent: AgentPrincipal,
      requestId: SlackRequestId,
      computer: AgentComputerSpec.optional(),
    })
    .strict(),
]);
export type GatewayAgentTurnBody = z.infer<typeof GatewayAgentTurnBody>;

export function isAgentSubject(sub: string | null | undefined): boolean {
  return typeof sub === "string" && sub.startsWith(agentSubjectPrefix);
}

export function agentSubject(agentId: string): string {
  return `${agentSubjectPrefix}${agentId}`;
}

export function agentIdOf(sub: string | null | undefined): string | null {
  if (!isAgentSubject(sub)) return null;
  const id = OrgId.safeParse((sub as string).slice(agentSubjectPrefix.length));
  return id.success ? id.data : null;
}
