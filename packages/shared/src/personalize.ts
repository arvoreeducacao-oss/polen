import { z } from "zod";
import { ModelSelection } from "./models.ts";

export const aiJobs = ["chat", "code", "research", "voice", "background", "titles"] as const;
export const AiJob = z.enum(aiJobs);
export type AiJob = z.infer<typeof AiJob>;

export const AiJobs = z.object({
  chat: ModelSelection.nullable().default(null),
  code: ModelSelection.nullable().default(null),
  research: ModelSelection.nullable().default(null),
  voice: ModelSelection.nullable().default(null),
  background: ModelSelection.nullable().default(null),
  titles: ModelSelection.nullable().default(null),
});
export type AiJobs = z.infer<typeof AiJobs>;

export const UpdateAiJobsBody = z.object({ job: AiJob, model: ModelSelection.nullable() });
export type UpdateAiJobsBody = z.infer<typeof UpdateAiJobsBody>;

export const maxSpendLimitMicros = 1_000_000 * 1_000_000;
const SpendMicros = z.number().int().min(0).max(maxSpendLimitMicros);

export const SpendLimits = z.object({
  monthlyMicros: SpendMicros.nullable().default(null),
  perConnection: z.record(z.string(), SpendMicros).default({}),
  timeZone: z.string().max(64).default("UTC"),
});
export type SpendLimits = z.infer<typeof SpendLimits>;

export const UpdateSpendLimitsBody = z.object({
  monthlyMicros: SpendMicros.nullable().optional(),
  connection: z.object({ connectionId: z.string().min(1).max(64), micros: SpendMicros.nullable() }).optional(),
  timeZone: z.string().min(1).max(64).optional(),
});
export type UpdateSpendLimitsBody = z.infer<typeof UpdateSpendLimitsBody>;

export const spendWarningShare = 0.8;

export const SpendState = z.enum(["none", "ok", "warning", "blocked"]);
export type SpendState = z.infer<typeof SpendState>;

const Tokens = { inputTokens: z.number().int(), outputTokens: z.number().int() };

export const UsageReport = z.object({
  month: z.string(),
  timeZone: z.string(),
  keys: z.object({ spentMicros: z.number().int(), limitMicros: z.number().int().nullable(), state: SpendState }),
  days: z.array(z.object({ day: z.string(), costMicros: z.number().int(), ...Tokens })),
  connections: z.array(
    z.object({
      connectionId: z.string(),
      costMicros: z.number().int(),
      limitMicros: z.number().int().nullable(),
      state: SpendState,
      ...Tokens,
    }),
  ),
  models: z.array(
    z.object({
      connectionId: z.string(),
      modelId: z.string(),
      costMicros: z.number().int().nullable(),
      replies: z.number().int(),
      ...Tokens,
    }),
  ),
});
export type UsageReport = z.infer<typeof UsageReport>;

export function spendState(spentMicros: number, limitMicros: number | null): SpendState {
  if (limitMicros === null) return "none";
  if (spentMicros >= limitMicros) return "blocked";
  if (spentMicros >= limitMicros * spendWarningShare) return "warning";
  return "ok";
}

export const ToolRule = z.enum(["allow", "ask", "never"]);
export type ToolRule = z.infer<typeof ToolRule>;

export const ConnectorTransport = z.enum(["http", "stdio"]);
export type ConnectorTransport = z.infer<typeof ConnectorTransport>;

export const ConnectorStatus = z.enum(["ready", "needs_auth", "error", "checking", "off"]);
export type ConnectorStatus = z.infer<typeof ConnectorStatus>;

export const connectorErrorCodes = [
  "unreachable",
  "auth_failed",
  "forbidden",
  "not_found",
  "server_error",
  "sign_in_unsupported",
  "github_link_needed",
  "github_token_needed",
  "bad_response",
  "command_failed",
  "timeout",
  "unknown",
] as const;
export const ConnectorErrorCode = z.enum(connectorErrorCodes);
export type ConnectorErrorCode = z.infer<typeof ConnectorErrorCode>;

export const ConnectorTool = z.object({
  name: z.string(),
  title: z.string().nullable(),
  description: z.string(),
  rule: ToolRule,
  readOnly: z.boolean(),
  destructive: z.boolean(),
});
export type ConnectorTool = z.infer<typeof ConnectorTool>;

export const Connector = z.object({
  id: z.string(),
  name: z.string(),
  transport: ConnectorTransport,
  url: z.string().nullable(),
  command: z.string().nullable(),
  catalogId: z.string().nullable(),
  enabled: z.boolean(),
  status: ConnectorStatus,
  errorCode: ConnectorErrorCode.nullable(),
  errorDetail: z.string().nullable().default(null),
  signedIn: z.boolean(),
  hasToken: z.boolean(),
  envNames: z.array(z.string()),
  tools: z.array(ConnectorTool),
  color: z.string().nullable(),
  createdAt: z.string(),
  companyBlocked: z.boolean().default(false),
  companyManaged: z.boolean().default(false),
});
export type Connector = z.infer<typeof Connector>;

export const CompanyCalledConnector = z.object({
  id: z.string(),
  name: z.string(),
  identity: z.enum(["polen", "shared"]),
  catalogId: z.string().nullable().default(null),
  url: z.string().nullable().default(null),
});
export type CompanyCalledConnector = z.infer<typeof CompanyCalledConnector>;

export const CatalogConnector = z.object({
  id: z.string(),
  name: z.string(),
  transport: ConnectorTransport,
  url: z.string().nullable(),
  command: z.string().nullable(),
  color: z.string(),
  companyClientOnly: z.boolean().default(false),
});
export type CatalogConnector = z.infer<typeof CatalogConnector>;

const ConnectorName = z.string().trim().min(1).max(60);
const EnvName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
  .max(100);

export const CreateConnectorBody = z.discriminatedUnion("transport", [
  z.object({
    transport: z.literal("http"),
    name: ConnectorName,
    url: z.url({ protocol: /^https?$/ }).max(500),
    token: z.string().trim().min(1).max(4000).optional(),
    catalogId: z.string().max(60).optional(),
  }),
  z.object({
    transport: z.literal("stdio"),
    name: ConnectorName,
    command: z.string().trim().min(1).max(2000),
    env: z.record(EnvName, z.string().max(4000)).optional(),
    catalogId: z.string().max(60).optional(),
  }),
]);
export type CreateConnectorBody = z.infer<typeof CreateConnectorBody>;

export const UpdateConnectorBody = z.object({
  name: ConnectorName.optional(),
  enabled: z.boolean().optional(),
  token: z.string().trim().min(1).max(4000).nullable().optional(),
});
export type UpdateConnectorBody = z.infer<typeof UpdateConnectorBody>;

export const SetToolRuleBody = z.object({ rule: ToolRule });

export const ConnectorResult = z.object({ connector: Connector, authUrl: z.string().nullable() });
export type ConnectorResult = z.infer<typeof ConnectorResult>;

export const SkillSource = z.enum(["created", "zip", "folder", "url", "claude"]);
export type SkillSource = z.infer<typeof SkillSource>;

export const skillNamePattern = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const skillFileName = "SKILL.md";
export const maxSkillFiles = 200;
export const maxSkillBytes = 10 * 1024 * 1024;
export const maxSkillFileBytes = 2 * 1024 * 1024;
export const maxArchiveBytes = 20 * 1024 * 1024;
export const SkillName = z.string().trim().toLowerCase().regex(skillNamePattern);

export const Skill = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  source: SkillSource,
  sourceRef: z.string().nullable(),
  enabled: z.boolean(),
  hasScripts: z.boolean(),
  files: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Skill = z.infer<typeof Skill>;

export const SkillDetail = Skill.extend({ content: z.string() });
export type SkillDetail = z.infer<typeof SkillDetail>;

export const MyCompanySkill = z.object({
  id: z.string().min(1).max(100),
  name: z.string().max(200),
  description: z.string().max(500).default(""),
  mode: z.enum(["always", "optional"]),
  on: z.boolean(),
});
export type MyCompanySkill = z.infer<typeof MyCompanySkill>;

export const MyCompanySkills = z.object({
  companyName: z.string().nullable(),
  ownSkills: z.boolean(),
  skills: z.array(MyCompanySkill).max(200),
});
export type MyCompanySkills = z.infer<typeof MyCompanySkills>;

export const CreateSkillBody = z.object({ name: SkillName, description: z.string().trim().min(1).max(1024) });
export type CreateSkillBody = z.infer<typeof CreateSkillBody>;

export const UpdateSkillBody = z.object({
  enabled: z.boolean().optional(),
  content: z.string().min(1).max(200_000).optional(),
});
export type UpdateSkillBody = z.infer<typeof UpdateSkillBody>;

export const ImportSkillUrlBody = z.object({ url: z.url({ protocol: /^https?$/ }).max(1000) });
export const ImportSkillFolderBody = z.object({ path: z.string().trim().min(1).max(1000) });

export const SkillImportProblem = z.enum(["no_skill", "bad_frontmatter", "too_large", "unreadable"]);
export type SkillImportProblem = z.infer<typeof SkillImportProblem>;

export const ImportSkillsResult = z.object({
  skills: z.array(Skill),
  skipped: z.array(z.object({ path: z.string(), problem: SkillImportProblem })),
});
export type ImportSkillsResult = z.infer<typeof ImportSkillsResult>;

export const LocalSkill = z.object({
  name: z.string(),
  description: z.string(),
  path: z.string(),
  imported: z.boolean(),
});
export type LocalSkill = z.infer<typeof LocalSkill>;

export const MemoryScope = z.enum(["everywhere", "project", "code"]);
export type MemoryScope = z.infer<typeof MemoryScope>;

export const MemorySource = z.enum(["chat", "manual", "agent"]);
export type MemorySource = z.infer<typeof MemorySource>;

export const memoryTopics = ["team", "projects", "preferences", "deadlines", "requests", "other"] as const;
export const MemoryTopic = z.enum(memoryTopics);
export type MemoryTopic = z.infer<typeof MemoryTopic>;

export const MemoryLayer = z.enum(["core", "index", "pending"]);
export type MemoryLayer = z.infer<typeof MemoryLayer>;

export const maxMemoryEvidence = 8;

export const Memory = z.object({
  id: z.string(),
  text: z.string(),
  scope: MemoryScope,
  projectId: z.string().nullable(),
  source: MemorySource,
  conversationId: z.string().nullable(),
  topic: MemoryTopic.nullable().default(null),
  layer: MemoryLayer.default("core"),
  evidence: z.array(z.string()).max(maxMemoryEvidence).default([]),
  checkedAt: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Memory = z.infer<typeof Memory>;

const MemoryText = z.string().trim().min(1).max(1000);

export const CreateMemoryBody = z.object({
  text: MemoryText,
  scope: MemoryScope.default("everywhere"),
  projectId: z.string().max(64).nullable().default(null),
});
export type CreateMemoryBody = z.infer<typeof CreateMemoryBody>;

export const UpdateMemoryBody = z.object({
  text: MemoryText.optional(),
  scope: MemoryScope.optional(),
  projectId: z.string().max(64).nullable().optional(),
});
export type UpdateMemoryBody = z.infer<typeof UpdateMemoryBody>;

export const MemoryPreferences = z.object({
  enabled: z.boolean().default(true),
  searchHistory: z.boolean().default(true),
});
export type MemoryPreferences = z.infer<typeof MemoryPreferences>;

export const MemoryPreferencesPatch = z.object({ enabled: z.boolean(), searchHistory: z.boolean() }).partial();

export const HistorySource = z.enum(["chatgpt", "claude"]);
export type HistorySource = z.infer<typeof HistorySource>;

export const HistoryExportPart = z.object({ filename: z.string(), url: z.string() });
export type HistoryExportPart = z.infer<typeof HistoryExportPart>;

export const HistoryImportResult = z.object({
  imported: z.number().int(),
  skipped: z.number().int(),
  updated: z.number().int().optional(),
  messages: z.number().int(),
  artifacts: z.number().int().optional(),
  projects: z.number().int().optional(),
  skippedProjects: z.number().int().optional(),
  cowork: z.number().int().optional(),
  exportParts: z.array(HistoryExportPart).optional(),
});
export type HistoryImportResult = z.infer<typeof HistoryImportResult>;

export const memoryToolName = "remember";
export const memoryRecallToolName = "recall";
export const personalizeToolLabels: Record<string, string> = {
  remember: "memory.toolRemembered",
  recall: "memory.toolRecalled",
  search_past_chats: "memory.toolSearched",
  read_past_chat: "memory.toolReadChat",
  load_skill: "skills.toolLoaded",
  read_skill_file: "skills.toolRead",
  writing_style_save: "writingStyle.toolSaved",
  writing_style_offer: "writingStyle.toolOffered",
  writing_style_check: "writingStyle.toolChecked",
};

export const answerStyles = ["default", "concise", "detailed", "formal", "casual"] as const;
export const AnswerStyle = z.enum(answerStyles);
export type AnswerStyle = z.infer<typeof AnswerStyle>;

export const PersonalInstructions = z.object({
  about: z.string().max(4000).default(""),
  instructions: z.string().max(4000).default(""),
  style: AnswerStyle.default("default"),
});
export type PersonalInstructions = z.infer<typeof PersonalInstructions>;

export const PersonalInstructionsPatch = z
  .object({ about: z.string().max(4000), instructions: z.string().max(4000), style: AnswerStyle })
  .partial();

export const DataSummary = z.object({
  chats: z.number().int(),
  importedChats: z.number().int(),
  memories: z.number().int(),
  skills: z.number().int(),
  connectors: z.number().int(),
});
export type DataSummary = z.infer<typeof DataSummary>;

export const projectIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

export const ProjectMemoryMode = z.enum(["shared", "project"]);
export type ProjectMemoryMode = z.infer<typeof ProjectMemoryMode>;

export const ProjectConnectorsBody = z.object({
  connectorIds: z.array(z.string().min(1).max(64)).max(100).nullable(),
});
export type ProjectConnectorsBody = z.infer<typeof ProjectConnectorsBody>;

export const ProjectMemoryBody = z.object({ scope: ProjectMemoryMode });
export type ProjectMemoryBody = z.infer<typeof ProjectMemoryBody>;
