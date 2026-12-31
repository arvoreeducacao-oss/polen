import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { bridgeServerName, planModels } from "@polen/shared";
import {
  ProviderError,
  type CheckResult,
  type CliSessionStore,
  type DiscoveredModel,
  type ProviderAdapter,
  type ProviderEvent,
  type ProviderRequest,
} from "../types.ts";
import {
  codexRunBridge,
  codexRunEffort,
  codexRunFolder,
  codexBridgedToolTimeout,
  codexRunImages,
  codexWithoutShell,
  type CodexLauncher,
  type CodexRun,
} from "./codex-run.ts";
import { findExecutable, runToCompletion, streamJsonLines } from "./process.ts";
import { lastUserTurn, turnsTheSessionMissed, userText, withEarlierConversation } from "./transcript.ts";

const Item = z
  .object({
    id: z.string().optional(),
    type: z.string(),
    text: z.string().optional(),
    command: z.string().optional(),
    status: z.string().optional(),
    aggregated_output: z.string().optional(),
    query: z.string().optional(),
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

export class CodexAdapter implements ProviderAdapter {
  readonly runsOwnTools = true;

  private readonly options: {
    connectionId: string;
    workRoot: string;
    sessions: CliSessionStore;
    env?: NodeJS.ProcessEnv;
    shell?: boolean;
    launcher?: CodexLauncher;
    reachable?: () => boolean;
  };

  constructor(options: {
    connectionId: string;
    workRoot: string;
    sessions: CliSessionStore;
    env?: NodeJS.ProcessEnv;
    shell?: boolean;
    launcher?: CodexLauncher;
    reachable?: () => boolean;
  }) {
    this.options = options;
  }

  launcher(): CodexLauncher | null {
    return this.options.launcher ?? null;
  }

  private executable(): string {
    const found = findExecutable("codex", this.options.env);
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
    const result = await runToCompletion(executable, ["login", "status"], {
      cwd: this.options.workRoot,
      env: this.options.env,
      timeoutMs: 30_000,
    }).catch(() => null);
    if (!result) return { ok: false, code: "unknown" };
    const output = `${result.stdout}\n${result.stderr}`;
    if (result.code !== 0 || !/logged in/i.test(output)) return { ok: false, code: "cli_signed_out" };
    return { ok: true, account: null };
  }

  async listModels(): Promise<DiscoveredModel[]> {
    return planModels("codex").map((model) => ({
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
    const cwd = join(this.options.workRoot, "codex", request.conversationId);
    if (!launcher) mkdirSync(cwd, { recursive: true, mode: 0o700 });

    const imageArgs: string[] = [];
    if (!launcher) {
      latest.blocks.forEach((block, index) => {
        if (block.type !== "image") return;
        const path = join(cwd, `image-${latest.seq}-${index}.${block.mime.split("/")[1] ?? "png"}`);
        writeFileSync(path, Buffer.from(block.base64, "base64"), { mode: 0o600 });
        imageArgs.push("--image", path);
      });
    }
    const effort =
      request.supportsEffort && request.effort
        ? request.effort === "xhigh" || request.effort === "max"
          ? "high"
          : request.effort
        : null;
    const base = [
      "exec",
      "--json",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      ...(this.options.shell === false ? codexWithoutShell : []),
      ...(request.modelId !== "default" ? ["--model", request.modelId] : []),
      ...(effort ? ["--config", `model_reasoning_effort="${effort}"`] : []),
      ...imageArgs,
      ...(request.toolBridge
        ? [
            "--config",
            `mcp_servers.${bridgeServerName}.url="${request.toolBridge.url}"`,
            "--config",
            `mcp_servers.${bridgeServerName}.bearer_token_env_var="POLEN_MCP_TOKEN"`,
            "--config",
            codexBridgedToolTimeout,
          ]
        : []),
    ];
    const args = stored ? [...base, "resume", stored.sessionId, "-"] : [...base, "-"];
    const instructions = stored ? "" : `${request.system}\n\n`;
    const prompt = instructions + withEarlierConversation(missed, userText(latest.blocks));

    const remote: CodexRun | null = launcher
      ? {
          variant: "chat",
          modelId: request.modelId,
          effort: codexRunEffort(effort),
          folder: codexRunFolder(request.conversationId),
          resumeId: stored?.sessionId ?? null,
          stdin: prompt,
          images: codexRunImages(latest.blocks),
          bridge: codexRunBridge(request.toolBridge),
        }
      : null;
    const lines =
      launcher && remote
        ? launcher(remote, request.signal)
        : streamJsonLines(executable ?? "codex", args, {
            cwd,
            env: this.options.env,
            stdin: prompt,
            signal: request.signal,
          });

    let threadId = stored?.sessionId ?? null;
    let failure: string | null = null;
    for await (const raw of lines) {
      const event = Event.safeParse(raw);
      if (!event.success) continue;
      const data = event.data;
      if (data.type === "thread.started" && data.thread_id) threadId = data.thread_id;
      else if (data.type === "item.completed" && data.item) {
        const item = data.item;
        if (item.type === "agent_message" && item.text) yield { type: "text", text: item.text };
        else if (item.type === "reasoning" && item.text) yield { type: "reasoning", text: item.text };
        else if (item.id && item.type !== "agent_message") {
          yield {
            type: "activity",
            id: item.id,
            name: item.type,
            title: item.command ?? item.query ?? null,
            input: null,
            status: item.status === "failed" ? "error" : "done",
            output: item.aggregated_output ? item.aggregated_output.slice(0, 4000) : null,
          };
        }
      } else if (
        data.type === "item.started" &&
        data.item?.id &&
        data.item.type !== "agent_message" &&
        data.item.type !== "reasoning"
      ) {
        yield {
          type: "activity",
          id: data.item.id,
          name: data.item.type,
          title: data.item.command ?? data.item.query ?? null,
          input: null,
          status: "running",
          output: null,
        };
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
    if (failure) {
      if (/usage limit|rate limit|hit your limit/i.test(failure)) throw new ProviderError("limit_reached");
      if (/log ?in|unauthori[sz]ed|auth/i.test(failure)) throw new ProviderError("cli_signed_out");
      throw new ProviderError("unknown", { detail: "codex turn failed" });
    }
    if (threadId) {
      await this.options.sessions.save(request.conversationId, this.options.connectionId, {
        sessionId: threadId,
        seenSeq: latest.seq,
      });
    }
    yield { type: "stop", reason: "end" };
  }
}
