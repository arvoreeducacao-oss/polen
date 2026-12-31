import { z } from "zod";

export const executorProtocolVersion = 1;
export const oldestExecutorProtocol = 1;
export const executorMaxMessageBytes = 16 * 1024 * 1024;

export const ExecutorCallId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
export const ExecutorOp = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/);
export type ExecutorOp = z.infer<typeof ExecutorOp>;

export const executorOps = {
  files: "workspace.fs",
  run: "workspace.run",
  terminal: "workspace.terminal",
  health: "workspace.health",
  worktree: "workspace.worktree",
  claude: "cli.claude",
  codex: "cli.codex",
  local: "local.model",
  browser: "browser.act",
  history: "history.export",
  cowork: "cowork.export",
  userBrowserStatus: "user_browser.status",
  userBrowserCall: "user_browser.call",
  userBrowserSetup: "user_browser.setup",
} as const;

export const executorAsks = { mcp: "mcp.call" } as const;

export const thisComputerLinkHost = "this-computer";
export const thisComputerBrowserPage = "browser";
export const thisComputerSettingsPath = "/this-computer/settings";

export const ExecutorPlanModel = z.object({
  modelId: z.string().min(1).max(120),
  label: z.string().min(1).max(200),
  contextTokens: z.number().int().nullable(),
  supportsEffort: z.boolean(),
  supportsImages: z.boolean(),
});
export type ExecutorPlanModel = z.infer<typeof ExecutorPlanModel>;

export const ExecutorPlanProvider = z.enum(["claude_code", "codex", "ollama", "lmstudio"]);
export type ExecutorPlanProvider = z.infer<typeof ExecutorPlanProvider>;

export const executorLocalProviders = ["ollama", "lmstudio"] as const;
export type ExecutorLocalProvider = (typeof executorLocalProviders)[number];

export function isExecutorLocalProvider(provider: string): provider is ExecutorLocalProvider {
  return (executorLocalProviders as readonly string[]).includes(provider);
}

export const ExecutorPlan = z.object({
  provider: ExecutorPlanProvider,
  label: z.string().min(1).max(100),
  models: z.array(ExecutorPlanModel).max(50),
});
export type ExecutorPlan = z.infer<typeof ExecutorPlan>;

export const ExecutorConsent = z.enum(["person", "mode", "engine"]);
export type ExecutorConsent = z.infer<typeof ExecutorConsent>;

type ExecutorQuestionMessage = { key: string; params: Record<string, string> };

export type ExecutorAnswer = "allow" | "always" | "deny";

export type ExecutorQuestionText = {
  title: string;
  detail: string;
  code: string | null;
  reason: string | null;
  points: string[];
  allow: string;
  always: string | null;
  deny: string;
};

export type ExecutorStepState = "done" | "now" | "waiting";

export type ExecutorStepText = {
  title: string;
  subtitle: string;
  steps: { text: string; state: ExecutorStepState }[];
  reopen: string;
  cancel: string;
};

export type ExecutorStepAction = "reopen" | "cancel" | "closed";

export const thisComputerQuestionPath = "/this-computer/question";

export type ExecutorQuestion =
  | { kind: "command" | "terminal" | "remove"; folder: string; command: string | null }
  | { kind: "history"; conversations: number }
  | { kind: "cowork"; sessions: number }
  | { kind: "browser"; message: ExecutorQuestionMessage | null; title: string; detail: string }
  | { kind: "user_browser"; message: ExecutorQuestionMessage | null; title: string; detail: string; always: boolean };

export const ExecutorAskEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mac_asking") }),
  z.object({ type: z.literal("mac_answered") }),
]);
export type ExecutorAskEvent = z.infer<typeof ExecutorAskEvent>;

export const WaitingMac = z.object({ id: z.string(), name: z.string() });
export type WaitingMac = z.infer<typeof WaitingMac>;

export const ExecutorRefusal = z.enum([
  "unsupported",
  "turned_off",
  "outside_folders",
  "denied_on_mac",
  "invalid",
  "busy",
  "failed",
  "gone",
  "timed_out",
  "cancelled",
]);
export type ExecutorRefusal = z.infer<typeof ExecutorRefusal>;

export const executorFolderLimit = 200;

export const ExecutorFolder = z.object({
  id: z.string().regex(/^fld_[a-z0-9]{16}$/),
  name: z.string().min(1).max(255),
  path: z.string().min(1).max(4096).startsWith("/"),
});
export type ExecutorFolder = z.infer<typeof ExecutorFolder>;

export const ExecutorVersionRefusal = z.enum(["version_too_old"]);
export type ExecutorVersionRefusal = z.infer<typeof ExecutorVersionRefusal>;

export const ExecutorDesktopMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), version: z.number().int().min(1).max(1000) }),
  z.object({ type: z.literal("folders"), folders: z.array(ExecutorFolder).max(executorFolderLimit) }),
  z.object({ type: z.literal("plans"), plans: z.array(ExecutorPlan).max(10) }),
  z.object({ type: z.literal("ask"), id: ExecutorCallId, op: ExecutorOp, input: z.unknown() }),
  z.object({ type: z.literal("event"), id: ExecutorCallId, data: z.unknown() }),
  z.object({ type: z.literal("done"), id: ExecutorCallId, value: z.unknown() }),
  z.object({ type: z.literal("refused"), id: ExecutorCallId, refusal: ExecutorRefusal }),
]);
export type ExecutorDesktopMessage = z.infer<typeof ExecutorDesktopMessage>;

export const ExecutorCloudMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("welcome"), version: z.number().int().min(1).max(1000) }),
  z.object({ type: z.literal("goodbye"), reason: ExecutorVersionRefusal }),
  z.object({ type: z.literal("call"), id: ExecutorCallId, op: ExecutorOp, input: z.unknown() }),
  z.object({ type: z.literal("cancel"), id: ExecutorCallId }),
  z.object({ type: z.literal("feed"), id: ExecutorCallId, data: z.unknown() }),
  z.object({ type: z.literal("answer"), id: ExecutorCallId, value: z.unknown() }),
  z.object({ type: z.literal("declined"), id: ExecutorCallId, refusal: ExecutorRefusal }),
]);
export type ExecutorCloudMessage = z.infer<typeof ExecutorCloudMessage>;

export const ExecutorState = z.enum(["off", "connecting", "connected", "asleep", "refused", "outdated", "failed"]);
export type ExecutorState = z.infer<typeof ExecutorState>;

export const ExecutorStatus = z.object({
  enabled: z.boolean(),
  linked: z.boolean(),
  state: ExecutorState,
});
export type ExecutorStatus = z.infer<typeof ExecutorStatus>;

export const ExecutorSettingsBody = z.object({ enabled: z.boolean() });
export type ExecutorSettingsBody = z.infer<typeof ExecutorSettingsBody>;

export const AddExecutorFolderBody = z.object({ path: z.string().trim().min(1).max(4096) });
export type AddExecutorFolderBody = z.infer<typeof AddExecutorFolderBody>;

export const ExecutorFolderFailure = z.enum([
  "folder_missing",
  "folder_not_directory",
  "folder_too_broad",
  "too_many_folders",
]);
export type ExecutorFolderFailure = z.infer<typeof ExecutorFolderFailure>;

export const ExecutorLogEntry = z.object({
  id: z.number().int(),
  at: z.string(),
  op: z.string(),
  outcome: z.union([z.literal("done"), ExecutorRefusal]),
  detail: z.string().nullable(),
});
export type ExecutorLogEntry = z.infer<typeof ExecutorLogEntry>;

export const ExecutorDesktop = z.object({
  id: z.string(),
  name: z.string(),
  version: z.number().int(),
  connectedAt: z.string(),
  folders: z.array(ExecutorFolder),
  plans: z.array(ExecutorPlan),
});
export type ExecutorDesktop = z.infer<typeof ExecutorDesktop>;
