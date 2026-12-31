import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ProxyToken } from "@polen/shared";
import type { TurnBridgeContext } from "../../../chat/turn-runner.ts";
import { CodexAdapter } from "../../../providers/cli/codex.ts";
import {
  codexBridgedToolTimeout,
  codexRunEffort,
  codexRunFolder,
  codexRunImages,
  codexWithoutShell,
} from "../../../providers/cli/codex-run.ts";
import { findExecutable, streamJsonLines } from "../../../providers/cli/process.ts";
import {
  lastUserTurn,
  turnsTheSessionMissed,
  userText,
  withEarlierConversation,
} from "../../../providers/cli/transcript.ts";
import {
  ProviderError,
  type CheckResult,
  type DiscoveredModel,
  type ProviderAdapter,
  type ProviderEvent,
  type ProviderRequest,
} from "../../../providers/types.ts";
import {
  codexCompanyConfig,
  codexCompanyEnv,
  companyRefusal,
  companyToken,
  returnToken,
  type CompanyAccess,
} from "./company-run.ts";
import { emptyCliFolder, mergeTools, type EngineDeps } from "./types.ts";
import { bridgeServerName, legacyBridgeServerName } from "@polen/shared";

const Change = z.object({ path: z.string(), kind: z.string().optional() }).loose();

const Item = z
  .object({
    id: z.string().optional(),
    type: z.string(),
    text: z.string().optional(),
    command: z.string().optional(),
    status: z.string().optional(),
    aggregated_output: z.string().optional(),
    exit_code: z.number().optional().nullable(),
    query: z.string().optional(),
    changes: z.array(Change).optional(),
    server: z.string().optional(),
    tool: z.string().optional(),
  })
  .loose();

const Event = z
  .object({
    type: z.string(),
    thread_id: z.string().optional(),
    item: Item.optional(),
    usage: z
      .object({
        input_tokens: z.number().optional(),
        cached_input_tokens: z.number().optional(),
        output_tokens: z.number().optional(),
      })
      .loose()
      .optional(),
    error: z.object({ message: z.string().optional() }).loose().optional(),
    message: z.string().optional(),
  })
  .loose();

export type CodexItem = z.infer<typeof Item>;

export function codexArgs(input: {
  workPath: string;
  modelId: string;
  effort: string | null;
  imageArgs: string[];
  bridge: { url: string } | null;
  resumeId: string | null;
  ownTools?: boolean;
  provider?: string[];
}): string[] {
  const sandbox =
    input.ownTools === false
      ? ["--sandbox", "read-only", ...codexWithoutShell]
      : ["--sandbox", "workspace-write", "--config", "sandbox_workspace_write.network_access=false"];
  const base = [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--cd",
    input.workPath,
    ...sandbox,
    "--config",
    'approval_policy="never"',
    ...(input.provider ?? []),
    ...(input.modelId !== "default" ? ["--model", input.modelId] : []),
    ...(input.effort ? ["--config", `model_reasoning_effort="${input.effort}"`] : []),
    ...input.imageArgs,
    ...(input.bridge
      ? [
          "--config",
          `mcp_servers.${bridgeServerName}.url="${input.bridge.url}"`,
          "--config",
          `mcp_servers.${bridgeServerName}.bearer_token_env_var="POLEN_MCP_TOKEN"`,
          "--config",
          codexBridgedToolTimeout,
        ]
      : []),
  ];
  return input.resumeId ? [...base, "resume", input.resumeId, "-"] : [...base, "-"];
}

export function codexActivity(item: CodexItem, status: "running" | "done" | "error"): ProviderEvent | null {
  if (!item.id || item.type === "agent_message" || item.type === "reasoning") return null;
  if (item.type === "command_execution") {
    return {
      type: "activity",
      id: item.id,
      name: "command_execution",
      title: item.command ?? null,
      input: { command: item.command ?? "" },
      status,
      output: item.aggregated_output ? item.aggregated_output.slice(0, 4000) : null,
    };
  }
  if (item.type === "file_change") {
    const paths = (item.changes ?? []).map((change) => change.path);
    return {
      type: "activity",
      id: item.id,
      name: "file_change",
      title: paths.join(", ") || null,
      input: { path: paths[0] ?? "", paths },
      status,
      output: null,
    };
  }
  if (item.type === "web_search") {
    return {
      type: "activity",
      id: item.id,
      name: "web_search",
      title: item.query ?? null,
      input: { query: item.query ?? "" },
      status,
      output: null,
    };
  }
  if (item.type === "mcp_tool_call") {
    return {
      type: "activity",
      id: item.id,
      name: item.tool ? `mcp__${item.server ?? bridgeServerName}__${item.tool}` : "mcp_tool_call",
      title: null,
      input: null,
      status,
      output: null,
    };
  }
  return null;
}

function isPolenMcpCall(item: CodexItem): boolean {
  const server = item.server ?? bridgeServerName;
  return item.type === "mcp_tool_call" && (server === bridgeServerName || server === legacyBridgeServerName);
}

export class WorkspaceCodexAdapter implements ProviderAdapter {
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
    const token = await companyToken(company, "codex", request.conversationId);
    try {
      yield* this.run(request, token);
    } finally {
      returnToken(company, token);
    }
  }

  private async *run(request: ProviderRequest, token: ProxyToken | null): AsyncGenerator<ProviderEvent> {
    const deps = this.deps;
    const launcher = this.base instanceof CodexAdapter ? this.base.launcher() : null;
    const ownTools =
      deps.remote !== true && token === null && launcher === null && !(await deps.gate.requiresCommandApproval());
    const session = await (ownTools && deps.prepareChange ? deps.prepareChange : deps.session)(request.conversationId);
    if (!session) throw new ProviderError("bad_request", { detail: "no code session" });
    const env = token ? codexCompanyEnv(deps.env(), token) : deps.env();
    const executable = launcher ? "codex" : findExecutable("codex", env);
    if (!executable) throw new ProviderError("cli_missing");
    const latest = lastUserTurn(request.turns);
    if (!latest) throw new ProviderError("bad_request", { detail: "no user message" });
    const stored = await deps.cliSessions.get(request.conversationId, this.connectionId);
    const missed = turnsTheSessionMissed(request.turns, this.connectionId, stored?.seenSeq ?? null);

    const imageDirectory = join(deps.dataDir, "code", "images", request.conversationId);
    const imageArgs: string[] = [];
    latest.blocks.forEach((block, index) => {
      if (block.type !== "image" || launcher) return;
      mkdirSync(imageDirectory, { recursive: true, mode: 0o700 });
      const path = join(imageDirectory, `image-${latest.seq}-${index}.${block.mime.split("/")[1] ?? "png"}`);
      writeFileSync(path, Buffer.from(block.base64, "base64"), { mode: 0o600 });
      imageArgs.push("--image", path);
    });
    const effort =
      request.supportsEffort && request.effort
        ? request.effort === "xhigh" || request.effort === "max"
          ? "high"
          : request.effort
        : null;
    const cwd = ownTools ? session.workPath : emptyCliFolder(deps.dataDir, request.conversationId);
    if (!ownTools && !launcher) mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const extra = deps.extraTools(request.conversationId, ownTools);
    const turn = this.turn;
    const bridgeTools = mergeTools(extra, turn?.tools ?? []);
    const bridge =
      bridgeTools.length > 0
        ? deps.bridge.open({
            tools: bridgeTools,
            conversationId: request.conversationId,
            signal: request.signal,
            onCall: turn?.onCall ?? (() => undefined),
            onParts: turn?.onParts ?? (() => undefined),
          })
        : null;
    const args = codexArgs({
      workPath: cwd,
      ownTools,
      ...(token ? { provider: codexCompanyConfig(token) } : {}),
      modelId: request.modelId,
      effort,
      imageArgs,
      bridge: bridge ? { url: `${deps.baseUrl()}/code-mcp/${bridge.sessionId}` } : null,
      resumeId: stored?.sessionId ?? null,
    });
    const instructions = stored ? "" : `${request.system}\n\n`;
    const prompt = instructions + withEarlierConversation(missed, userText(latest.blocks));

    let threadId = stored?.sessionId ?? null;
    let failure: string | null = null;
    try {
      const lines = launcher
        ? launcher(
            {
              variant: "code",
              modelId: request.modelId,
              effort: codexRunEffort(effort),
              folder: codexRunFolder(request.conversationId),
              resumeId: stored?.sessionId ?? null,
              stdin: prompt,
              images: codexRunImages(latest.blocks),
              bridge: bridge ? { path: `/code-mcp/${bridge.sessionId}`, token: bridge.token } : null,
            },
            request.signal,
          )
        : streamJsonLines(executable, args, {
            cwd,
            env: bridge ? { ...env, POLEN_MCP_TOKEN: bridge.token } : env,
            stdin: prompt,
            signal: request.signal,
          });
      for await (const raw of lines) {
        const event = Event.safeParse(raw);
        if (!event.success) continue;
        const data = event.data;
        if (data.type === "thread.started" && data.thread_id) {
          threadId = data.thread_id;
        } else if (data.type === "item.started" && data.item) {
          if (data.item.type === "command_execution" && data.item.command) {
            deps.console.command(session.conversationId, data.item.command);
          }
          if (!(turn && isPolenMcpCall(data.item))) {
            const activity = codexActivity(data.item, "running");
            if (activity) yield activity;
          }
        } else if (data.type === "item.completed" && data.item) {
          const item = data.item;
          if (item.type === "agent_message" && item.text) yield { type: "text", text: item.text };
          else if (item.type === "reasoning" && item.text) yield { type: "reasoning", text: item.text };
          else {
            if (item.type === "command_execution" && item.aggregated_output) {
              deps.console.output(session.conversationId, item.aggregated_output);
            }
            if (!(turn && isPolenMcpCall(item))) {
              const failed = item.status === "failed" || (typeof item.exit_code === "number" && item.exit_code !== 0);
              const activity = codexActivity(item, failed ? "error" : "done");
              if (activity) yield activity;
            }
          }
        } else if (data.type === "turn.completed" && data.usage) {
          yield {
            type: "usage",
            inputTokens: (data.usage.input_tokens ?? 0) + (data.usage.cached_input_tokens ?? 0),
            outputTokens: data.usage.output_tokens ?? 0,
            costUsd: null,
          };
        } else if (data.type === "turn.failed" || data.type === "error") {
          failure = data.error?.message ?? data.message ?? "error";
        }
      }
    } finally {
      bridge?.close();
    }
    if (failure) {
      if (token) {
        const refusal = companyRefusal(failure);
        if (refusal) throw refusal;
        if (/unauthori[sz]ed|forbidden|401|403/i.test(failure)) throw new ProviderError("auth");
      }
      if (/usage limit|rate limit|hit your limit/i.test(failure)) throw new ProviderError("limit_reached");
      if (/log ?in|unauthori[sz]ed|auth/i.test(failure)) throw new ProviderError("cli_signed_out");
      throw new ProviderError("unknown", { detail: "codex turn failed" });
    }
    if (threadId) {
      await deps.cliSessions.save(request.conversationId, this.connectionId, {
        sessionId: threadId,
        seenSeq: latest.seq,
      });
    }
    yield { type: "stop", reason: "end" };
  }
}
