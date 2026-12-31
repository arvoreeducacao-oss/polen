import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { bridgeServerName, bridgeToolName, bridgeToolPermission, isBridgeTool, planModels } from "@polen/shared";
import {
  ProviderError,
  type CheckResult,
  type CliSessionStore,
  type DiscoveredModel,
  type ProviderAdapter,
  type ProviderEvent,
  type ProviderRequest,
  type ProviderUserBlock,
  type UsageWindow,
} from "../types.ts";
import { bridgePathOf, claudeBridgeEnv, runClaude, type ClaudeLauncher, type ClaudeRun } from "./claude-run.ts";
import { findExecutable, runToCompletion } from "./process.ts";
import { lastUserTurn, turnsTheSessionMissed, withEarlierConversation } from "./transcript.ts";

const AuthStatus = z.object({ loggedIn: z.boolean(), email: z.string().optional().nullable() }).loose();

const RateLimitInfo = z
  .object({
    status: z.string(),
    resetsAt: z.number().optional().nullable(),
    rateLimitType: z.string().optional().nullable(),
    unifiedWindows: z
      .record(z.string(), z.object({ utilization: z.number().optional().nullable() }).loose())
      .optional(),
  })
  .loose();

const Line = z
  .object({
    type: z.string(),
    subtype: z.string().optional(),
    session_id: z.string().optional(),
    event: z.unknown().optional(),
    message: z.unknown().optional(),
    error: z.string().optional().nullable(),
    rate_limit_info: z.unknown().optional(),
    is_error: z.boolean().optional(),
    result: z.string().optional(),
    usage: z.unknown().optional(),
    num_turns: z.number().optional().catch(undefined),
  })
  .loose();

const subscriptionRefusals = new Set(["oauth_org_not_allowed", "billing_error"]);

const StreamEvent = z
  .object({
    type: z.string(),
    index: z.number().optional(),
    delta: z
      .object({
        type: z.string(),
        text: z.string().optional(),
        thinking: z.string().optional(),
        partial_json: z.string().optional(),
      })
      .loose()
      .optional(),
    content_block: z
      .object({ type: z.string(), id: z.string().optional(), name: z.string().optional() })
      .loose()
      .optional(),
  })
  .loose();

const ContentBlock = z
  .object({
    type: z.string(),
    id: z.string().optional(),
    name: z.string().optional(),
    input: z.unknown().optional(),
    tool_use_id: z.string().optional(),
    is_error: z.boolean().optional(),
  })
  .loose();

const MessageWithContent = z.object({ content: z.array(ContentBlock).optional() }).loose();

const Usage = z
  .object({
    input_tokens: z.number().optional(),
    output_tokens: z.number().optional(),
    cache_read_input_tokens: z.number().optional(),
    cache_creation_input_tokens: z.number().optional(),
  })
  .loose();

function remoteRun(request: ProviderRequest, sessionId: string, resume: boolean, stdin: string): ClaudeRun {
  const path = request.toolBridge ? bridgePathOf(request.toolBridge.url) : null;
  return {
    variant: "chat",
    modelId: request.modelId,
    effort: request.supportsEffort && request.effort ? request.effort : null,
    system: request.system,
    sessionId,
    resume,
    stdin,
    bridge: request.toolBridge && path ? { path, token: request.toolBridge.token } : null,
  };
}

export class ClaudeCodeAdapter implements ProviderAdapter {
  readonly runsOwnTools = true;
  readonly placesTurnContext = true;

  private readonly options: {
    connectionId: string;
    workRoot: string;
    sessions: CliSessionStore;
    env?: NodeJS.ProcessEnv;
    launcher?: ClaudeLauncher;
    reachable?: () => boolean;
  };

  constructor(options: {
    connectionId: string;
    workRoot: string;
    sessions: CliSessionStore;
    env?: NodeJS.ProcessEnv;
    launcher?: ClaudeLauncher;
    reachable?: () => boolean;
  }) {
    this.options = options;
  }

  launcher(): ClaudeLauncher | null {
    return this.options.launcher ?? null;
  }

  private executable(): string {
    const found = findExecutable("claude", this.options.env);
    if (!found) throw new ProviderError("cli_missing");
    return found;
  }

  async check(): Promise<CheckResult> {
    if (this.options.launcher)
      return this.options.reachable?.() === false ? { ok: false, code: "unknown" } : { ok: true, account: null };
    let executable: string;
    try {
      executable = this.executable();
    } catch {
      return { ok: false, code: "cli_missing" };
    }
    const result = await runToCompletion(executable, ["auth", "status", "--json"], {
      cwd: this.options.workRoot,
      env: this.options.env,
      timeoutMs: 60_000,
    }).catch(() => null);
    if (!result) return { ok: false, code: "unknown" };
    const start = result.stdout.indexOf("{");
    const parsed = start >= 0 ? AuthStatus.safeParse(safeJson(result.stdout.slice(start))) : null;
    if (!parsed?.success || !parsed.data.loggedIn) return { ok: false, code: "cli_signed_out" };
    return { ok: true, account: parsed.data.email ?? null };
  }

  async listModels(): Promise<DiscoveredModel[]> {
    return planModels("claude_code").map((model) => ({
      modelId: model.modelId,
      label: model.label,
      contextTokens: model.contextTokens,
      supportsEffort: model.efforts.length > 0,
      supportsImages: model.supportsImages,
      inputPerMillionUsd: null,
      outputPerMillionUsd: null,
    }));
  }

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderEvent> {
    const launcher = this.options.launcher ?? null;
    const executable = launcher ? null : this.executable();
    const latest = lastUserTurn(request.turns);
    if (!latest) throw new ProviderError("bad_request", { detail: "no user message" });
    const stored = request.freshSession
      ? null
      : await this.options.sessions.get(request.conversationId, this.options.connectionId);
    const missed = turnsTheSessionMissed(request.turns, this.options.connectionId, stored?.seenSeq ?? null);
    const sessionId = stored?.sessionId ?? randomUUID();
    const cwd = join(this.options.workRoot, "claude", request.conversationId);
    if (!launcher) mkdirSync(cwd, { recursive: true, mode: 0o700 });

    const tools = request.webSearch ? "WebSearch,WebFetch" : "";
    const mcpConfigPath = join(cwd, "polen-mcp.json");
    if (request.toolBridge && !launcher) {
      writeFileSync(
        mcpConfigPath,
        JSON.stringify({
          mcpServers: {
            [bridgeServerName]: {
              type: "http",
              url: request.toolBridge.url,
              headers: { Authorization: "Bearer ${POLEN_MCP_TOKEN}" },
            },
          },
        }),
        { mode: 0o600 },
      );
    }
    const allowed = [
      ...(tools ? ["WebSearch", "WebFetch"] : []),
      ...(request.toolBridge ? [bridgeToolPermission] : []),
    ];
    const args = [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--model",
      request.modelId,
      ...(request.supportsEffort && request.effort ? ["--effort", request.effort] : []),
      "--tools",
      tools,
      ...(allowed.length > 0 ? ["--allowedTools", ...allowed] : []),
      "--system-prompt",
      request.system,
      ...(request.toolBridge ? ["--mcp-config", mcpConfigPath] : []),
      "--strict-mcp-config",
      "--setting-sources",
      "",
      "--permission-mode",
      "dontAsk",
      ...(stored ? ["--resume", sessionId] : ["--session-id", sessionId]),
    ];
    const stdin = `${JSON.stringify({
      type: "user",
      message: {
        role: "user",
        content: withTurnContext(
          toClaudeContent(latest.blocks, missed.length ? withEarlierConversation(missed, "") : ""),
          request.context,
        ),
      },
    })}\n`;

    let lastWindow: UsageWindow | null = null;
    const bridgeCalls = new Set<string>();
    const bridgeInputs = new Map<number, { id: string; name: string }>();
    let signedOut = false;
    let subscriptionRefused = false;
    let limitText: string | null = null;
    let completed = false;
    const env = request.toolBridge
      ? {
          ...(this.options.env ?? process.env),
          POLEN_MCP_TOKEN: request.toolBridge.token,
          ...claudeBridgeEnv,
        }
      : this.options.env;
    const remote = launcher ? remoteRun(request, sessionId, Boolean(stored), stdin) : null;
    const lines =
      launcher && remote
        ? launcher(remote, request.signal)
        : runClaude(executable ?? "claude", args, {
            cwd,
            env,
            stdin,
            signal: request.signal,
            systemPromptFolder: cwd,
          });
    for await (const raw of lines) {
      const line = Line.safeParse(raw);
      if (!line.success) continue;
      const data = line.data;
      if (data.type === "stream_event") {
        const event = StreamEvent.safeParse(data.event);
        if (!event.success) continue;
        const block = event.data.content_block;
        if (event.data.type === "content_block_start" && event.data.index !== undefined) {
          if (block?.type === "tool_use" && block.id && block.name && isBridgeTool(block.name)) {
            bridgeInputs.set(event.data.index, { id: block.id, name: bridgeToolName(block.name) });
          } else bridgeInputs.delete(event.data.index);
        }
        if (event.data.type === "content_block_delta" && event.data.delta) {
          if (event.data.delta.type === "text_delta" && event.data.delta.text) {
            yield { type: "text", text: event.data.delta.text };
          } else if (event.data.delta.type === "thinking_delta" && event.data.delta.thinking) {
            yield { type: "reasoning", text: event.data.delta.thinking };
          } else if (event.data.delta.type === "input_json_delta" && event.data.delta.partial_json) {
            const tool = event.data.index === undefined ? undefined : bridgeInputs.get(event.data.index);
            if (tool) yield { type: "tool_input", ...tool, delta: event.data.delta.partial_json };
          }
        }
      } else if (data.type === "assistant") {
        if (data.error === "authentication_failed") signedOut = true;
        if (data.error === "rate_limit") limitText = "rate_limit";
        if (data.error && subscriptionRefusals.has(data.error)) subscriptionRefused = true;
        const message = MessageWithContent.safeParse(data.message);
        for (const block of message.success ? (message.data.content ?? []) : []) {
          if (block.id && block.name && isBridgeTool(block.name)) bridgeCalls.add(block.id);
          if (
            (block.type === "tool_use" || block.type === "server_tool_use") &&
            block.id &&
            block.name &&
            !isBridgeTool(block.name)
          ) {
            yield {
              type: "activity",
              id: block.id,
              name: block.name,
              title: null,
              input: block.input ?? null,
              status: "running",
              output: null,
            };
          }
        }
      } else if (data.type === "user") {
        const message = MessageWithContent.safeParse(data.message);
        for (const block of message.success ? (message.data.content ?? []) : []) {
          if (block.type === "tool_result" && block.tool_use_id && !bridgeCalls.has(block.tool_use_id)) {
            yield {
              type: "activity",
              id: block.tool_use_id,
              name: "",
              title: null,
              input: null,
              status: block.is_error ? "error" : "done",
              output: null,
            };
          }
        }
      } else if (data.type === "rate_limit_event") {
        const info = RateLimitInfo.safeParse(data.rate_limit_info);
        if (info.success) {
          lastWindow = toUsageWindow(info.data);
          yield { type: "usage_window", window: lastWindow };
        }
      } else if (data.type === "result") {
        completed = true;
        const usage = Usage.safeParse(data.usage);
        if (usage.success) {
          yield {
            type: "usage",
            inputTokens:
              (usage.data.input_tokens ?? 0) +
              (usage.data.cache_read_input_tokens ?? 0) +
              (usage.data.cache_creation_input_tokens ?? 0),
            outputTokens: usage.data.output_tokens ?? 0,
            costUsd: null,
            ...(data.num_turns && data.num_turns >= 1 ? { calls: Math.round(data.num_turns) } : {}),
          };
        }
        if (data.is_error) {
          if (signedOut) throw new ProviderError("cli_signed_out");
          if (subscriptionRefused) throw new ProviderError("no_credit");
          if (limitText || lastWindow?.status === "rejected" || /limit/i.test(data.result ?? "")) {
            throw new ProviderError("limit_reached", { resetsAt: lastWindow?.resetsAt ?? null });
          }
          throw new ProviderError("unknown", { detail: data.subtype ?? "error" });
        }
      }
    }
    if (signedOut) throw new ProviderError("cli_signed_out");
    if (subscriptionRefused) throw new ProviderError("no_credit");
    if (!completed) {
      if (lastWindow?.status === "rejected")
        throw new ProviderError("limit_reached", { resetsAt: lastWindow.resetsAt });
      throw new ProviderError("unknown", { detail: "the CLI stopped without a result" });
    }
    await this.options.sessions.save(request.conversationId, this.options.connectionId, {
      sessionId,
      seenSeq: latest.seq,
    });
    yield { type: "stop", reason: "end" };
  }
}

function withTurnContext(content: unknown[], context: string | null | undefined): unknown[] {
  return context?.trim() ? [...content, { type: "text", text: context }] : content;
}

function toClaudeContent(blocks: ProviderUserBlock[], preface: string): unknown[] {
  const content: unknown[] = [];
  if (preface) content.push({ type: "text", text: preface });
  for (const block of blocks) {
    if (block.type === "text") content.push({ type: "text", text: block.text });
    else if (block.type === "file_text") {
      content.push({ type: "text", text: `<file name="${block.name}">\n${block.text}\n</file>` });
    } else if (block.type === "image") {
      content.push({ type: "image", source: { type: "base64", media_type: block.mime, data: block.base64 } });
    } else if (block.type === "document") {
      content.push({
        type: "document",
        title: block.name,
        source: { type: "base64", media_type: block.mime, data: block.base64 },
      });
    }
  }
  if (content.length === 0) content.push({ type: "text", text: "" });
  return content;
}

function toUsageWindow(info: z.infer<typeof RateLimitInfo>): UsageWindow {
  const windows = info.unifiedWindows ? Object.entries(info.unifiedWindows) : [];
  const main = info.rateLimitType ? info.unifiedWindows?.[info.rateLimitType] : undefined;
  const utilization = main?.utilization ?? windows[0]?.[1].utilization ?? null;
  const status =
    info.status === "rejected" ? "rejected" : info.status === "allowed_warning" ? "allowed_warning" : "allowed";
  return {
    status,
    utilization: utilization ?? null,
    resetsAt: info.resetsAt ? new Date(info.resetsAt * 1000).toISOString() : null,
    window: info.rateLimitType ?? null,
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
