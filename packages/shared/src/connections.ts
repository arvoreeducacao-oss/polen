import { z } from "zod";
import { CodeEngine } from "./code.ts";

export const connectionKinds = ["api_key", "plan", "local", "company"] as const;
export const ConnectionKind = z.enum(connectionKinds);
export type ConnectionKind = z.infer<typeof ConnectionKind>;

export const providerIds = [
  "anthropic",
  "openai",
  "google",
  "openrouter",
  "vercel",
  "mistral",
  "custom",
  "claude_code",
  "codex",
  "gemini_cli",
  "ollama",
  "lmstudio",
] as const;
export const ProviderId = z.enum(providerIds);
export type ProviderId = z.infer<typeof ProviderId>;

export type ProviderInfo = {
  id: ProviderId;
  kind: ConnectionKind;
  name: string;
  needsKey: boolean;
  needsBaseUrl: boolean;
  defaultBaseUrl?: string;
  cliCommand?: string;
  family: "claude" | "openai" | "gemini" | "open";
};

export const providers: Record<ProviderId, ProviderInfo> = {
  anthropic: {
    id: "anthropic",
    kind: "api_key",
    name: "Anthropic",
    needsKey: true,
    needsBaseUrl: false,
    family: "claude",
  },
  openai: { id: "openai", kind: "api_key", name: "OpenAI", needsKey: true, needsBaseUrl: false, family: "openai" },
  google: { id: "google", kind: "api_key", name: "Google", needsKey: true, needsBaseUrl: false, family: "gemini" },
  openrouter: {
    id: "openrouter",
    kind: "api_key",
    name: "OpenRouter",
    needsKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    family: "open",
  },
  vercel: {
    id: "vercel",
    kind: "api_key",
    name: "AI Gateway",
    needsKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: "https://ai-gateway.vercel.sh/v1",
    family: "open",
  },
  mistral: {
    id: "mistral",
    kind: "api_key",
    name: "Mistral",
    needsKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: "https://api.mistral.ai/v1",
    family: "open",
  },
  custom: { id: "custom", kind: "api_key", name: "Custom API", needsKey: false, needsBaseUrl: true, family: "open" },
  claude_code: {
    id: "claude_code",
    kind: "plan",
    name: "Claude plan",
    needsKey: false,
    needsBaseUrl: false,
    cliCommand: "claude",
    family: "claude",
  },
  codex: {
    id: "codex",
    kind: "plan",
    name: "ChatGPT plan",
    needsKey: false,
    needsBaseUrl: false,
    cliCommand: "codex",
    family: "openai",
  },
  gemini_cli: {
    id: "gemini_cli",
    kind: "plan",
    name: "Gemini plan",
    needsKey: false,
    needsBaseUrl: false,
    cliCommand: "gemini",
    family: "gemini",
  },
  ollama: {
    id: "ollama",
    kind: "local",
    name: "Ollama",
    needsKey: false,
    needsBaseUrl: true,
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    family: "open",
  },
  lmstudio: {
    id: "lmstudio",
    kind: "local",
    name: "LM Studio",
    needsKey: false,
    needsBaseUrl: true,
    defaultBaseUrl: "http://127.0.0.1:1234/v1",
    family: "open",
  },
};

export const connectionStatuses = ["ready", "checking", "error", "limited"] as const;
export const ConnectionStatus = z.enum(connectionStatuses);
export type ConnectionStatus = z.infer<typeof ConnectionStatus>;

export const connectionErrorCodes = [
  "invalid_key",
  "no_credit",
  "unreachable",
  "cli_missing",
  "cli_signed_out",
  "no_models",
  "rate_limited",
  "unknown",
] as const;
export const ConnectionErrorCode = z.enum(connectionErrorCodes);
export type ConnectionErrorCode = z.infer<typeof ConnectionErrorCode>;

export const UsageWindow = z.object({
  status: z.enum(["allowed", "allowed_warning", "rejected"]),
  utilization: z.number().nullable(),
  resetsAt: z.string().nullable(),
  window: z.string().nullable(),
});
export type UsageWindow = z.infer<typeof UsageWindow>;

export const Connection = z.object({
  id: z.string(),
  provider: ProviderId,
  kind: ConnectionKind,
  label: z.string(),
  baseUrl: z.string().nullable(),
  account: z.string().nullable(),
  status: ConnectionStatus,
  errorCode: ConnectionErrorCode.nullable(),
  limitResetsAt: z.string().nullable(),
  usageWindow: UsageWindow.nullable(),
  position: z.number().int(),
  hasKey: z.boolean(),
  createdAt: z.string(),
  engines: z.array(CodeEngine).optional(),
});
export type Connection = z.infer<typeof Connection>;

export const CreateConnectionBody = z.object({
  provider: ProviderId,
  label: z.string().trim().min(1).max(60).optional(),
  apiKey: z.string().trim().min(1).max(500).optional(),
  baseUrl: z.url().max(300).optional(),
});
export type CreateConnectionBody = z.infer<typeof CreateConnectionBody>;

export const UpdateConnectionBody = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  apiKey: z.string().trim().min(1).max(500).optional(),
  baseUrl: z.url().max(300).optional(),
  position: z.number().int().min(0).optional(),
});
export type UpdateConnectionBody = z.infer<typeof UpdateConnectionBody>;

export const DetectedPlan = z.object({
  provider: ProviderId,
  installed: z.boolean(),
  signedIn: z.boolean(),
  account: z.string().nullable(),
  version: z.string().nullable(),
});
export type DetectedPlan = z.infer<typeof DetectedPlan>;

export const planLoginProviders = ["claude_code", "codex", "gemini_cli"] as const;
export const PlanLoginProvider = z.enum(planLoginProviders);
export type PlanLoginProvider = z.infer<typeof PlanLoginProvider>;

export const planLoginFailures = [
  "cli_missing",
  "terminal_unavailable",
  "no_link",
  "rejected",
  "timed_out",
  "exited",
  "still_signed_out",
] as const;
export const PlanLoginFailure = z.enum(planLoginFailures);
export type PlanLoginFailure = z.infer<typeof PlanLoginFailure>;

export const PlanLogin = z.discriminatedUnion("status", [
  z.object({ provider: PlanLoginProvider, status: z.literal("idle") }),
  z.object({ provider: PlanLoginProvider, status: z.literal("starting") }),
  z.object({
    provider: PlanLoginProvider,
    status: z.literal("waiting"),
    url: z.url(),
    code: z.string().nullable(),
    needsCode: z.boolean(),
    expiresAt: z.string(),
  }),
  z.object({ provider: PlanLoginProvider, status: z.literal("checking") }),
  z.object({ provider: PlanLoginProvider, status: z.literal("done"), account: z.string().nullable() }),
  z.object({ provider: PlanLoginProvider, status: z.literal("failed"), reason: PlanLoginFailure }),
]);
export type PlanLogin = z.infer<typeof PlanLogin>;

export const SubmitPlanLoginCodeBody = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .regex(/^[\x21-\x7e]+$/),
});
export type SubmitPlanLoginCodeBody = z.infer<typeof SubmitPlanLoginCodeBody>;
