import { z } from "zod";
import { ApprovalQuestion } from "./questions.ts";
import { ApprovalSecret } from "./vault.ts";

export const ApprovalKind = z.enum([
  "command",
  "tool",
  "file_write",
  "network",
  "publish",
  "connector",
  "secret",
  "question",
]);
export type ApprovalKind = z.infer<typeof ApprovalKind>;

export const ApprovalDecision = z.enum(["allow_once", "allow_session", "allow_always", "deny"]);
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

export const PermissionRule = z.enum(["allow", "ask", "deny"]);
export type PermissionRule = z.infer<typeof PermissionRule>;

const allowedOnlyOnTheDesktop: Record<ApprovalKind, boolean> = {
  command: true,
  tool: true,
  file_write: true,
  network: true,
  publish: true,
  connector: true,
  secret: true,
  question: true,
};

export function desktopTakesAllowFromCloud(kind: ApprovalKind): boolean {
  return !allowedOnlyOnTheDesktop[kind];
}

export const ApprovalStatus = z.enum(["pending", "allowed", "denied", "expired"]);
export type ApprovalStatus = z.infer<typeof ApprovalStatus>;

export const ApprovalDecider = z.enum(["person", "allow_everything"]);
export type ApprovalDecider = z.infer<typeof ApprovalDecider>;

export const AllowEverything = z.object({
  on: z.boolean().default(false),
  changedAt: z.string().nullable().default(null),
});
export type AllowEverything = z.infer<typeof AllowEverything>;

export const AllowEverythingBody = z.object({ on: z.boolean() }).strict();

export const CompanyAlwaysAsk = z.enum(["publishCode", "sendMessages", "runCommands"]);
export type CompanyAlwaysAsk = z.infer<typeof CompanyAlwaysAsk>;

export const AllowEverythingCompany = z.object({
  readable: z.boolean(),
  alwaysAsk: z.array(CompanyAlwaysAsk),
});
export type AllowEverythingCompany = z.infer<typeof AllowEverythingCompany>;

export const ApprovalMessage = z.object({
  key: z.string().min(1).max(200),
  params: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
});
export type ApprovalMessage = z.infer<typeof ApprovalMessage>;

export const outsideReadsScope = "outside_reads";
export const outsideReadsMessageKeys = ["approval.outsideReads.mail", "approval.outsideReads.items"] as const;

export function isOutsideReads(approval: { message?: ApprovalMessage | null | undefined }): boolean {
  return outsideReadsMessageKeys.some((key) => key === approval.message?.key);
}

export const ConnectPromptState = z.enum(["connect", "blocked", "asked"]);
export type ConnectPromptState = z.infer<typeof ConnectPromptState>;

export const ApprovalConnector = z.object({
  connectorId: z.string().nullable(),
  catalogId: z.string().nullable(),
  name: z.string().max(60),
  url: z.string().nullable(),
  reason: z.string().max(300),
  cause: z.enum(["needed", "signed_out", "wider_access"]).default("needed"),
  state: ConnectPromptState,
});
export type ApprovalConnector = z.infer<typeof ApprovalConnector>;

export const ApprovalPlace = z.object({
  connector: z.string().min(1).max(300),
  channelId: z.string().min(1).max(200),
  name: z.string().max(200).nullable(),
});
export type ApprovalPlace = z.infer<typeof ApprovalPlace>;

export function samePlace(
  a: Pick<ApprovalPlace, "connector" | "channelId">,
  b: Pick<ApprovalPlace, "connector" | "channelId">,
): boolean {
  return a.connector === b.connector && a.channelId === b.channelId;
}

export const ApprovalChoice = z.object({ value: z.string().min(1).max(200), label: z.string().min(1).max(200) });
export type ApprovalChoice = z.infer<typeof ApprovalChoice>;

export const Approval = z.object({
  id: z.string(),
  conversationId: z.string(),
  messageId: z.string().nullable(),
  kind: ApprovalKind,
  title: z.string(),
  message: ApprovalMessage.nullish(),
  detail: z.string(),
  source: z.string(),
  status: ApprovalStatus,
  decision: ApprovalDecision.nullable(),
  sessionAllowed: z.boolean(),
  alwaysAllowed: z.boolean().optional(),
  decidedBy: ApprovalDecider.nullish(),
  connector: ApprovalConnector.nullish(),
  secret: ApprovalSecret.nullish(),
  question: ApprovalQuestion.nullish(),
  place: ApprovalPlace.nullish(),
  choices: z.array(ApprovalChoice).nullish(),
  createdAt: z.string(),
});
export type Approval = z.infer<typeof Approval>;

const appConversationPrefix = "app:";

export function appConversationId(appId: string): string {
  return `${appConversationPrefix}${appId}`;
}

export function appIdOfConversation(conversationId: string): string | null {
  return conversationId.startsWith(appConversationPrefix) ? conversationId.slice(appConversationPrefix.length) : null;
}

export function approvalPath(conversationId: string): string {
  const appId = appIdOfConversation(conversationId);
  if (appId !== null) return `/apps/${encodeURIComponent(appId)}`;
  return `/c/${encodeURIComponent(conversationId)}#approval`;
}

export const desktopRequestsPath = "/settings/devices";

export const DecideApprovalBody = z.object({
  decision: ApprovalDecision,
  choice: z.string().min(1).max(200).optional(),
});

export const ConnectPromptAction = z.enum(["connect", "not_now", "asked"]);
export type ConnectPromptAction = z.infer<typeof ConnectPromptAction>;

export const ConnectPromptBody = z.object({ action: ConnectPromptAction });

export const ConnectPromptResult = z.object({
  status: z.enum(["connected", "needs_auth", "error", "closed"]),
  authUrl: z.string().nullable(),
});
export type ConnectPromptResult = z.infer<typeof ConnectPromptResult>;
