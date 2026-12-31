import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { planModels } from "@polen/shared";
import {
  ProviderError,
  type CheckResult,
  type DiscoveredModel,
  type ProviderAdapter,
  type ProviderEvent,
  type ProviderRequest,
} from "../types.ts";
import { findExecutable, streamJsonLines } from "./process.ts";
import { lastUserTurn, renderTranscript, userText } from "./transcript.ts";

const Event = z
  .object({
    type: z.string(),
    role: z.string().optional(),
    content: z.string().optional(),
    delta: z.boolean().optional(),
    tool_name: z.string().optional(),
    tool_id: z.string().optional(),
    status: z.string().optional(),
    message: z.string().optional(),
    stats: z.object({ input_tokens: z.number().optional(), output_tokens: z.number().optional() }).loose().optional(),
  })
  .loose();

export class GeminiCliAdapter implements ProviderAdapter {
  readonly runsOwnTools = true;

  private readonly options: { workRoot: string; env?: NodeJS.ProcessEnv };

  constructor(options: { workRoot: string; env?: NodeJS.ProcessEnv }) {
    this.options = options;
  }

  private executable(): string {
    const found = findExecutable("gemini", this.options.env);
    if (!found) throw new ProviderError("cli_missing");
    return found;
  }

  async check(): Promise<CheckResult> {
    try {
      this.executable();
    } catch {
      return { ok: false, code: "cli_missing" };
    }
    const home = this.options.env?.HOME ?? homedir();
    const signedIn = existsSync(join(home, ".gemini", "oauth_creds.json")) || Boolean(this.options.env?.GEMINI_API_KEY);
    return signedIn ? { ok: true, account: null } : { ok: false, code: "cli_signed_out" };
  }

  async listModels(): Promise<DiscoveredModel[]> {
    return planModels("gemini_cli").map((model) => ({
      modelId: model.modelId,
      label: model.label,
      contextTokens: model.contextTokens,
      supportsEffort: false,
      supportsImages: false,
      inputPerMillionUsd: null,
      outputPerMillionUsd: null,
    }));
  }

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderEvent> {
    const executable = this.executable();
    const latest = lastUserTurn(request.turns);
    if (!latest) throw new ProviderError("bad_request", { detail: "no user message" });
    const cwd = join(this.options.workRoot, "gemini", request.conversationId);
    mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const earlier = request.turns.filter((turn) => turn !== latest);
    const prompt = [
      request.system,
      earlier.length ? `<conversation>\n${renderTranscript(earlier)}\n</conversation>` : "",
      userText(latest.blocks),
    ]
      .filter(Boolean)
      .join("\n\n");
    const args = [
      "--output-format",
      "stream-json",
      ...(request.modelId !== "default" ? ["--model", request.modelId] : []),
      "--prompt",
      "-",
    ];
    let failure: string | null = null;
    for await (const raw of streamJsonLines(executable, args, {
      cwd,
      env: this.options.env,
      stdin: prompt,
      signal: request.signal,
    })) {
      const event = Event.safeParse(raw);
      if (!event.success) continue;
      const data = event.data;
      if (data.type === "message" && data.role === "assistant" && data.content)
        yield { type: "text", text: data.content };
      else if (data.type === "tool_use" && data.tool_id) {
        yield {
          type: "activity",
          id: data.tool_id,
          name: data.tool_name ?? "tool",
          title: null,
          input: null,
          status: "running",
          output: null,
        };
      } else if (data.type === "tool_result" && data.tool_id) {
        yield {
          type: "activity",
          id: data.tool_id,
          name: data.tool_name ?? "tool",
          title: null,
          input: null,
          status: data.status === "error" ? "error" : "done",
          output: null,
        };
      } else if (data.type === "result" && data.stats) {
        yield {
          type: "usage",
          inputTokens: data.stats.input_tokens ?? 0,
          outputTokens: data.stats.output_tokens ?? 0,
          costUsd: null,
        };
      } else if (data.type === "error") {
        failure = data.message ?? "error";
      }
    }
    if (failure) {
      if (/quota|limit/i.test(failure)) throw new ProviderError("limit_reached");
      throw new ProviderError("unknown", { detail: "gemini turn failed" });
    }
    yield { type: "stop", reason: "end" };
  }
}
