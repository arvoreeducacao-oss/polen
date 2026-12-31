import type { ConnectionErrorCode, Effort, ProviderId, ToolImage, ToolStatus } from "@polen/shared";

export type ProviderUserBlock =
  | { type: "text"; text: string }
  | { type: "image"; mime: string; base64: string }
  | { type: "document"; name: string; mime: string; base64: string; text?: string | null; pages?: number | null }
  | { type: "file_text"; name: string; text: string }
  | { type: "video"; name: string; mime: string; base64: string }
  | { type: "audio"; name: string; mime: string; base64: string };

export type ProviderToolCall = { id: string; name: string; input: unknown };

export type ProviderToolResult = { toolCallId: string; output: string; isError: boolean; images?: ToolImage[] };

export type NativeAssistant = { provider: ProviderId; modelId: string; content: unknown };

export type ProviderRound = {
  text: string;
  toolCalls: ProviderToolCall[];
  toolResults: ProviderToolResult[];
  native: NativeAssistant | null;
};

export type ProviderTurn =
  | { role: "user"; blocks: ProviderUserBlock[]; seq: number }
  | { role: "assistant"; rounds: ProviderRound[]; seq: number; connectionId: string | null };

export type CliSession = { sessionId: string; seenSeq: number };

export interface CliSessionStore {
  get(conversationId: string, connectionId: string): Promise<CliSession | null>;
  save(conversationId: string, connectionId: string, session: CliSession): Promise<void>;
}

export type ProviderTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type ProviderRequest = {
  modelId: string;
  system: string;
  turns: ProviderTurn[];
  pendingRounds: ProviderRound[];
  tools: ProviderTool[];
  effort: Effort | null;
  supportsEffort: boolean;
  webSearch: boolean;
  conversationId: string;
  toolBridge: { url: string; token: string } | null;
  signal: AbortSignal;
  context?: string | null;
  freshSession?: boolean;
};

export type UsageWindow = {
  status: "allowed" | "allowed_warning" | "rejected";
  utilization: number | null;
  resetsAt: string | null;
  window: string | null;
};

export type ProviderEvent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool_call"; call: ProviderToolCall }
  | { type: "tool_input"; id: string; name: string; delta: string }
  | {
      type: "activity";
      id: string;
      name: string;
      title: string | null;
      input: unknown;
      status: ToolStatus;
      output: string | null;
    }
  | { type: "source"; url: string; title: string }
  | { type: "usage"; inputTokens: number; outputTokens: number; costUsd: number | null; calls?: number }
  | { type: "usage_window"; window: UsageWindow }
  | { type: "native"; native: NativeAssistant }
  | { type: "stop"; reason: "end" | "tool_calls" | "max_tokens" | "refusal" | "pause" };

export type DiscoveredModel = {
  modelId: string;
  label: string;
  contextTokens: number | null;
  supportsEffort: boolean;
  supportsImages: boolean;
  inputPerMillionUsd: number | null;
  outputPerMillionUsd: number | null;
};

export type CheckResult = { ok: true; account: string | null } | { ok: false; code: ConnectionErrorCode };

export interface ProviderAdapter {
  readonly runsOwnTools: boolean;
  readonly placesTurnContext?: boolean;
  stream(request: ProviderRequest): AsyncGenerator<ProviderEvent>;
  listModels(): Promise<DiscoveredModel[]>;
  check(): Promise<CheckResult>;
}

export type ProviderErrorCode =
  | "auth"
  | "no_credit"
  | "limit_reached"
  | "rate_limited"
  | "unreachable"
  | "cli_missing"
  | "cli_signed_out"
  | "bad_request"
  | "too_large"
  | "aborted"
  | "company_removed"
  | "unknown";

export function companyLimitReached(message: string): boolean {
  return message.includes("polen_limit_reached") || message.includes("moss_limit_reached");
}

const tooLargeMessage =
  /prompt is too long|too many (input )?tokens|context (length|window)|maximum context|input is too long|request (entity )?too large|payload too large|too large/i;

export function requestTooLarge(status: number | undefined, message: string): boolean {
  if (status === 413) return true;
  return status === 400 && tooLargeMessage.test(message);
}

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly resetsAt: string | null;

  constructor(code: ProviderErrorCode, options: { resetsAt?: string | null; detail?: string } = {}) {
    super(options.detail ? `${code}: ${options.detail}` : code);
    this.name = "ProviderError";
    this.code = code;
    this.resetsAt = options.resetsAt ?? null;
  }
}

export function checkCodeFor(error: unknown): ConnectionErrorCode {
  if (!(error instanceof ProviderError)) return "unknown";
  switch (error.code) {
    case "auth":
      return "invalid_key";
    case "no_credit":
      return "no_credit";
    case "rate_limited":
    case "limit_reached":
      return "rate_limited";
    case "unreachable":
      return "unreachable";
    case "cli_missing":
      return "cli_missing";
    case "cli_signed_out":
      return "cli_signed_out";
    default:
      return "unknown";
  }
}
