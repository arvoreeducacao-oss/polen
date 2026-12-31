import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ProxyToken } from "@polen/shared";
import type { TurnBridgeContext } from "../../../chat/turn-runner.ts";
import { ClaudeCodeAdapter } from "../../../providers/cli/claude-code.ts";
import { claudeBridgeEnv, runClaude, type ClaudeLauncher } from "../../../providers/cli/claude-run.ts";
import { findExecutable } from "../../../providers/cli/process.ts";
import {
  lastUserTurn,
  renderTranscript,
  turnsTheSessionMissed,
  withEarlierConversation,
} from "../../../providers/cli/transcript.ts";
import {
  ProviderError,
  type CheckResult,
  type DiscoveredModel,
  type ProviderAdapter,
  type ProviderEvent,
  type ProviderRequest,
  type ProviderTurn,
  type ProviderUserBlock,
  type UsageWindow,
} from "../../../providers/types.ts";
import { claudeCompanyEnv, companyRefusal, companyToken, returnToken, type CompanyAccess } from "./company-run.ts";
import type { CodeSessionRow } from "../schema.ts";
import { worktreePending } from "../worktree.ts";
import { deniedMessage, movedMessage, permissionTool, permissionToolName } from "./permission-tool.ts";
import { emptyCliFolder, mergeTools, type EngineDeps } from "./types.ts";
import { brand } from "@polen/shared/brand";
import { bridgeServerName, bridgeToolName, bridgeToolPermission, bridgeToolPrefix, isBridgeTool } from "@polen/shared";

export const claudeTools = ["Bash", "Read", "Edit", "Write", "Glob", "Grep", "NotebookEdit", "WebFetch", "WebSearch"];
export const claudeAskRules = ["Bash", "Edit", "Write", "MultiEdit", "NotebookEdit", "WebFetch", "WebSearch"];

const Line = z
  .object({
    type: z.string(),
    subtype: z.string().optional(),
    event: z.unknown().optional(),
    message: z.unknown().optional(),
    error: z.string().optional().nullable(),
    rate_limit_info: z.unknown().optional(),
    is_error: z.boolean().optional(),
    result: z.string().optional(),
    usage: z.unknown().optional(),
  })
  .loose();

const isPermissionTool = (name: string) => isBridgeTool(name) && bridgeToolName(name) === permissionToolName;

const StreamEvent = z
  .object({
    type: z.string(),
    index: z.number().int().nonnegative().optional(),
    content_block: z
      .object({ type: z.string(), id: z.string().optional(), name: z.string().optional() })
      .loose()
      .optional(),
    delta: z
      .object({
        type: z.string(),
        text: z.string().optional(),
        thinking: z.string().optional(),
        partial_json: z.string().optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

const TextBlock = z.object({ type: z.string(), text: z.string().optional() }).loose();

const ContentBlock = z
  .object({
    type: z.string(),
    id: z.string().optional(),
    name: z.string().optional(),
    input: z.unknown().optional(),
    tool_use_id: z.string().optional(),
    is_error: z.boolean().optional(),
    content: z.union([z.string(), z.array(TextBlock)]).optional(),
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

export function toolResultText(content: string | { type: string; text?: string }[] | undefined): string {
  if (typeof content === "string") return content;
  return (content ?? [])
    .map((block) => (block.type === "text" ? (block.text ?? "") : ""))
    .filter(Boolean)
    .join("\n");
}

export function claudeArgs(input: {
  modelId: string;
  effort: string | null;
  system: string;
  mcpConfigPath: string;
  sessionId: string;
  resume: boolean;
  ownTools?: boolean;
}): string[] {
  const head = [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--model",
    input.modelId,
    ...(input.effort ? ["--effort", input.effort] : []),
  ];
  const session = input.resume ? ["--resume", input.sessionId] : ["--session-id", input.sessionId];
  if (input.ownTools === false) {
    return [
      ...head,
      "--tools",
      "",
      "--allowedTools",
      bridgeToolPermission,
      "--append-system-prompt",
      input.system,
      "--mcp-config",
      input.mcpConfigPath,
      "--strict-mcp-config",
      "--setting-sources",
      "",
      "--permission-mode",
      "dontAsk",
      ...session,
    ];
  }
  return [
    ...head,
    "--restricted",
    "--tools",
    claudeTools.join(","),
    "--setting-sources",
    "",
    "--settings",
    JSON.stringify({ permissions: { ask: claudeAskRules }, disableAllHooks: true }),
    "--append-system-prompt",
    input.system,
    "--mcp-config",
    input.mcpConfigPath,
    "--strict-mcp-config",
    "--permission-mode",
    "manual",
    "--permission-prompt-tool",
    `${bridgeToolPrefix}${permissionToolName}`,
    ...session,
  ];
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

type ClaudePass = {
  cwd: string;
  sessionId: string;
  resume: boolean;
  content: unknown[];
  holdChanges: boolean;
};

type PassOutcome = { moved: boolean; said: string; did: string[] };

const changingTools = new Set(["Bash", "Edit", "Write", "MultiEdit", "NotebookEdit"]);

function mayChangeFiles(toolName: string): boolean {
  return changingTools.has(toolName);
}

function stepSummary(toolName: string, input: unknown): string {
  const fields = (input ?? {}) as Record<string, unknown>;
  const target = ["command", "file_path", "path", "pattern", "url", "query"]
    .map((name) => fields[name])
    .find((value): value is string => typeof value === "string" && value.length > 0);
  return target ? `${toolName} ${target.slice(0, 200)}` : toolName;
}

function earlierConversation(turns: ProviderTurn[], latest: ProviderTurn): string {
  const earlier = turns.filter((turn) => turn !== latest);
  if (earlier.length === 0) return "";
  return [
    "Here is the conversation so far, for context:",
    "<conversation>",
    renderTranscript(earlier),
    "</conversation>",
  ].join("\n");
}

export function movedNote(session: CodeSessionRow, progress: Pick<PassOutcome, "said" | "did">): string {
  const did = progress.did.length > 0 ? ` You already did this there: ${progress.did.join("; ")}.` : "";
  const said = progress.said.trim() ? ` You already wrote this to the person: """${progress.said.trim()}"""` : "";
  return [
    `Earlier in this same reply you worked in the person's own checkout.${did}${said}`,
    `Then you went to change something. ${brand.name} has given this conversation its own copy of the repository at ${session.workPath}, on the new branch ${session.branch ?? "of its own"} from ${session.baseBranch ?? "the current commit"}, so the person's checkout stays untouched.`,
    "Work only there from now on. Carry on from where you stopped, without repeating what you already wrote.",
  ].join("\n");
}

export class WorkspaceClaudeAdapter implements ProviderAdapter {
  readonly runsOwnTools = true;
  private readonly deps: EngineDeps;
  private readonly connectionId: string;
  private readonly base: ProviderAdapter;
  private readonly company: CompanyAccess | null;
  private readonly turn: TurnBridgeContext | null;

  constructor(options: {
    deps: EngineDeps;
    connectionId: string;
    base: ProviderAdapter;
    company?: CompanyAccess;
    turn?: TurnBridgeContext;
  }) {
    this.deps = options.deps;
    this.connectionId = options.connectionId;
    this.base = options.base;
    this.company = options.company ?? null;
    this.turn = options.turn ?? null;
  }

  check(): Promise<CheckResult> {
    return this.base.check();
  }

  listModels(): Promise<DiscoveredModel[]> {
    return this.base.listModels();
  }

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderEvent> {
    const company = this.company;
    if (!company) {
      yield* this.run(request, null);
      return;
    }
    const token = await companyToken(company, "claude_code", request.conversationId);
    try {
      yield* this.run(request, token);
    } finally {
      returnToken(company, token);
    }
  }

  private async *run(request: ProviderRequest, token: ProxyToken | null): AsyncGenerator<ProviderEvent> {
    const deps = this.deps;
    let session = await deps.session(request.conversationId);
    if (!session) throw new ProviderError("bad_request", { detail: "no code session" });
    const env = deps.env();
    const launcher = this.base instanceof ClaudeCodeAdapter ? this.base.launcher() : null;
    const executable = launcher ? "claude" : findExecutable("claude", env);
    if (!executable) throw new ProviderError("cli_missing");
    const latest = lastUserTurn(request.turns);
    if (!latest) throw new ProviderError("bad_request", { detail: "no user message" });
    const stored = await deps.cliSessions.get(request.conversationId, this.connectionId);
    const missed = turnsTheSessionMissed(request.turns, this.connectionId, stored?.seenSeq ?? null);
    const ownTools = deps.remote !== true && token === null && launcher === null;
    let pass: ClaudePass = {
      cwd: ownTools ? session.workPath : emptyCliFolder(deps.dataDir, request.conversationId),
      sessionId: stored?.sessionId ?? randomUUID(),
      resume: Boolean(stored),
      content: toClaudeContent(latest.blocks, missed.length ? withEarlierConversation(missed, "") : ""),
      holdChanges: ownTools && worktreePending(session),
    };
    for (;;) {
      const outcome = yield* this.runPass({ request, token, executable, env, session, pass, ownTools, launcher });
      if (!outcome.moved || !pass.holdChanges) break;
      const moved = await deps.session(request.conversationId);
      if (!moved || moved.workPath === pass.cwd)
        throw new ProviderError("unknown", { detail: "the session did not move" });
      session = moved;
      pass = {
        cwd: moved.workPath,
        sessionId: randomUUID(),
        resume: false,
        content: [
          ...toClaudeContent(latest.blocks, earlierConversation(request.turns, latest)),
          { type: "text", text: movedNote(moved, outcome) },
        ],
        holdChanges: false,
      };
    }
    await deps.cliSessions.save(request.conversationId, this.connectionId, {
      sessionId: pass.sessionId,
      seenSeq: latest.seq,
    });
    yield { type: "stop", reason: "end" };
  }

  private async *runPass(input: {
    request: ProviderRequest;
    token: ProxyToken | null;
    executable: string;
    env: NodeJS.ProcessEnv;
    session: CodeSessionRow;
    pass: ClaudePass;
    ownTools: boolean;
    launcher: ClaudeLauncher | null;
  }): AsyncGenerator<ProviderEvent, PassOutcome> {
    const { request, token, executable, env, session, pass, ownTools, launcher } = input;
    const deps = this.deps;
    const cwd = pass.cwd;
    if (!ownTools && !launcher) mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const codeTools = ownTools
      ? [
          permissionTool({ session: deps.session, gate: deps.gate, prepareChange: deps.prepareChange }),
          ...deps.extraTools(request.conversationId, true),
        ]
      : deps.extraTools(request.conversationId, false);
    const turn = this.turn;
    const bridge = deps.bridge.open({
      tools: mergeTools(codeTools, turn?.tools ?? []),
      conversationId: request.conversationId,
      signal: request.signal,
      onCall: turn
        ? (event) => {
            if (event.name === permissionToolName) return;
            turn.onCall(event);
          }
        : () => undefined,
      onParts: turn?.onParts ?? (() => undefined),
    });
    const configDirectory = join(deps.dataDir, "code", "mcp");
    const mcpConfigPath = join(configDirectory, `${request.conversationId}-${bridge.sessionId}.json`);
    if (!launcher) mkdirSync(configDirectory, { recursive: true, mode: 0o700 });
    if (!launcher)
      writeFileSync(
        mcpConfigPath,
        JSON.stringify({
          mcpServers: {
            [bridgeServerName]: {
              type: "http",
              url: `${deps.baseUrl()}/code-mcp/${bridge.sessionId}`,
              headers: { Authorization: "Bearer ${POLEN_MCP_TOKEN}" },
            },
          },
        }),
        { mode: 0o600 },
      );

    const args = claudeArgs({
      modelId: request.modelId,
      effort: request.supportsEffort ? request.effort : null,
      system: request.system,
      mcpConfigPath,
      sessionId: pass.sessionId,
      resume: pass.resume,
      ownTools,
    });
    const stdin = `${JSON.stringify({ type: "user", message: { role: "user", content: pass.content } })}\n`;

    const toolNames = new Map<string, string>();
    const bridgeCalls = new Set<string>();
    const bridgeInputs = new Map<number, { id: string; name: string }>();
    const held = new Map<string, { name: string; input: unknown }>();
    const progress: PassOutcome = { moved: false, said: "", did: [] };
    const started = (id: string, name: string, toolInput: unknown): ProviderEvent => {
      if (pass.holdChanges) progress.did.push(stepSummary(name, toolInput));
      const command = name === "Bash" ? (toolInput as { command?: unknown } | null)?.command : null;
      if (typeof command === "string") deps.console.command(session.conversationId, command);
      return { type: "activity", id, name, title: null, input: toolInput, status: "running", output: null };
    };
    let lastWindow: UsageWindow | null = null;
    let signedOut = false;
    let limitText: string | null = null;
    let completed = false;
    try {
      const lines = launcher
        ? launcher(
            {
              variant: "code",
              modelId: request.modelId,
              effort: request.supportsEffort ? request.effort : null,
              system: request.system,
              sessionId: pass.sessionId,
              resume: pass.resume,
              stdin,
              bridge: { path: `/code-mcp/${bridge.sessionId}`, token: bridge.token },
            },
            request.signal,
          )
        : runClaude(executable, args, {
            cwd,
            systemPromptFolder: configDirectory,
            env: token
              ? claudeCompanyEnv(
                  { ...env, POLEN_MCP_TOKEN: bridge.token, ...claudeBridgeEnv },
                  token,
                  request.modelId,
                  this.company?.smallModelId ?? null,
                )
              : { ...env, POLEN_MCP_TOKEN: bridge.token, ...claudeBridgeEnv },
            stdin,
            signal: request.signal,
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
            if (
              block?.type === "tool_use" &&
              block.id &&
              block.name &&
              isBridgeTool(block.name) &&
              !isPermissionTool(block.name)
            ) {
              bridgeInputs.set(event.data.index, { id: block.id, name: bridgeToolName(block.name) });
            } else bridgeInputs.delete(event.data.index);
          }
          if (event.data.type === "content_block_delta" && event.data.delta) {
            if (event.data.delta.type === "text_delta" && event.data.delta.text) {
              if (pass.holdChanges) progress.said = `${progress.said}${event.data.delta.text}`.slice(-2000);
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
          const message = MessageWithContent.safeParse(data.message);
          for (const block of message.success ? (message.data.content ?? []) : []) {
            if ((block.type !== "tool_use" && block.type !== "server_tool_use") || !block.id || !block.name) continue;
            if (isPermissionTool(block.name)) continue;
            if (turn && isBridgeTool(block.name)) {
              bridgeCalls.add(block.id);
              if (pass.holdChanges) progress.did.push(stepSummary(bridgeToolName(block.name), block.input ?? null));
              continue;
            }
            toolNames.set(block.id, block.name);
            if (pass.holdChanges && mayChangeFiles(block.name)) {
              held.set(block.id, { name: block.name, input: block.input ?? null });
              continue;
            }
            yield started(block.id, block.name, block.input ?? null);
          }
        } else if (data.type === "user") {
          const message = MessageWithContent.safeParse(data.message);
          for (const block of message.success ? (message.data.content ?? []) : []) {
            if (
              block.type !== "tool_result" ||
              !block.tool_use_id ||
              bridgeCalls.has(block.tool_use_id) ||
              !toolNames.has(block.tool_use_id)
            )
              continue;
            const output = toolResultText(block.content);
            if (output.startsWith(movedMessage)) {
              progress.moved = true;
              continue;
            }
            const waiting = held.get(block.tool_use_id);
            if (waiting) {
              held.delete(block.tool_use_id);
              yield started(block.tool_use_id, waiting.name, waiting.input);
            }
            const denied = Boolean(block.is_error) && output.startsWith(deniedMessage.slice(0, 30));
            if (toolNames.get(block.tool_use_id) === "Bash") {
              if (denied) deps.console.note(session.conversationId, "denied", "bad");
              else deps.console.output(session.conversationId, output.endsWith("\n") ? output : `${output}\n`);
            }
            yield {
              type: "activity",
              id: block.tool_use_id,
              name: "",
              title: null,
              input: null,
              status: denied ? "denied" : block.is_error ? "error" : "done",
              output: output.slice(0, 4000),
            };
          }
          if (progress.moved) break;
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
            };
          }
          if (data.is_error) {
            if (token) {
              const refusal = companyRefusal(`${data.result ?? ""} ${limitText ?? ""}`);
              if (refusal) throw refusal;
              if (signedOut) throw new ProviderError("auth");
            }
            if (signedOut) throw new ProviderError("cli_signed_out");
            if (limitText || lastWindow?.status === "rejected" || /limit/i.test(data.result ?? "")) {
              throw new ProviderError("limit_reached", { resetsAt: lastWindow?.resetsAt ?? null });
            }
            throw new ProviderError("unknown", { detail: data.subtype ?? "error" });
          }
        }
      }
    } finally {
      bridge.close();
      rmSync(mcpConfigPath, { force: true });
    }
    if (progress.moved) return progress;
    if (signedOut) throw new ProviderError(token ? "auth" : "cli_signed_out");
    if (!completed) {
      if (lastWindow?.status === "rejected")
        throw new ProviderError("limit_reached", { resetsAt: lastWindow.resetsAt });
      throw new ProviderError("unknown", { detail: "the CLI stopped without a result" });
    }
    return progress;
  }
}
