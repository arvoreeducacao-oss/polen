import { createHash, timingSafeEqual } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import {
  bridgeServerName,
  executorAsks,
  type ExecutorPlan,
  type ExecutorPlanProvider,
  planModels,
} from "@polen/shared";
import { newSecretToken } from "../ids.ts";
import {
  ClaudeRun,
  bridgedToolTimeoutMs,
  claudeBridgeEnv,
  claudeRunArgs,
  runClaude,
} from "../providers/cli/claude-run.ts";
import { CodexRun, codexRunArgs } from "../providers/cli/codex-run.ts";
import { findExecutable, streamJsonLines } from "../providers/cli/process.ts";
import { ExecutorRefused, type AskOutcome, type ExecutorHandler } from "./client.ts";

const maxStderrChars = 4000;

const RelayAnswer = z.object({
  status: z.number().int().min(100).max(599),
  contentType: z.string().max(200),
  body: z.string(),
});

function hash(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

type Relay = { tokenHash: Buffer; path: string; token: string };

export class McpRelay {
  private readonly relays = new Map<string, Relay>();
  private readonly ask: (op: string, input: unknown, options: { timeoutMs: number }) => Promise<AskOutcome>;
  private readonly baseUrl: () => string;

  constructor(options: {
    ask: (op: string, input: unknown, options: { timeoutMs: number }) => Promise<AskOutcome>;
    baseUrl: () => string;
  }) {
    this.ask = options.ask;
    this.baseUrl = options.baseUrl;
  }

  open(bridge: { path: string; token: string }): { url: string; token: string; close: () => void } {
    const id = newSecretToken().slice(0, 24);
    const token = newSecretToken();
    this.relays.set(id, { tokenHash: hash(token), ...bridge });
    return { url: `${this.baseUrl()}/executor-mcp/${id}`, token, close: () => this.relays.delete(id) };
  }

  routes(): Hono {
    const app = new Hono();
    app.post("/:id", async (c) => {
      const relay = this.relays.get(c.req.param("id"));
      const header = c.req.header("authorization") ?? "";
      const presented = header.startsWith("Bearer ") ? hash(header.slice(7)) : null;
      if (!relay || !presented || !timingSafeEqual(presented, relay.tokenHash)) {
        return c.json({ error: "unauthorized" }, 401);
      }
      const body = await c.req.text();
      if (body.length > 10_000_000) return c.json({ error: "too_large" }, 413);
      const outcome = await this.ask(
        executorAsks.mcp,
        { path: relay.path, token: relay.token, body },
        { timeoutMs: bridgedToolTimeoutMs },
      );
      const answer = outcome.ok ? RelayAnswer.safeParse(outcome.value) : null;
      if (!answer?.success) return c.json({ error: "unavailable" }, 502);
      return c.body(answer.data.body, answer.data.status as 200, { "content-type": answer.data.contentType });
    });
    app.get("/:id", (c) => c.body(null, 405));
    return app;
  }
}

export function macClaudeHandler(options: {
  folder: string;
  env: () => NodeJS.ProcessEnv;
  relay: McpRelay;
}): ExecutorHandler {
  return {
    summary: (input) => {
      const run = ClaudeRun.safeParse(input);
      return run.success ? `claude ${run.data.variant} with ${run.data.modelId}` : null;
    },
    run: async (input, call) => {
      const run = ClaudeRun.safeParse(input);
      if (!run.success) throw new ExecutorRefused("invalid");
      const env = options.env();
      const executable = findExecutable("claude", env);
      if (!executable) throw new ExecutorRefused("unsupported");
      const cwd = join(options.folder, run.data.sessionId);
      mkdirSync(cwd, { recursive: true, mode: 0o700 });
      const relay = run.data.bridge ? options.relay.open(run.data.bridge) : null;
      const configPath = relay ? join(cwd, "polen-mcp.json") : null;
      try {
        if (relay && configPath) {
          writeFileSync(
            configPath,
            JSON.stringify({
              mcpServers: {
                [bridgeServerName]: {
                  type: "http",
                  url: relay.url,
                  headers: { Authorization: "Bearer ${POLEN_MCP_TOKEN}" },
                },
              },
            }),
            { mode: 0o600 },
          );
        }
        const lines = runClaude(executable, claudeRunArgs(run.data, configPath), {
          cwd,
          systemPromptFolder: cwd,
          env: relay ? { ...env, POLEN_MCP_TOKEN: relay.token, ...claudeBridgeEnv } : env,
          stdin: run.data.stdin,
          signal: call.signal,
        });
        let next = await lines.next();
        while (!next.done) {
          call.emit({ line: next.value });
          next = await lines.next();
        }
        return { code: next.value.code, stderr: next.value.stderr.slice(-maxStderrChars) };
      } catch (error) {
        if (error instanceof ExecutorRefused) throw error;
        throw new ExecutorRefused(call.signal.aborted ? "cancelled" : "failed");
      } finally {
        relay?.close();
        if (configPath) rmSync(configPath, { force: true });
      }
    },
  };
}

const sharedPlanNames = { claude_code: "Claude Code", codex: "Codex" } as const;
type CliPlanProvider = keyof typeof sharedPlanNames & ExecutorPlanProvider;

export function macPlansOf(
  connections: { provider: string; kind: string; status: string; label: string }[],
): ExecutorPlan[] {
  return (Object.keys(sharedPlanNames) as CliPlanProvider[]).flatMap((provider) => {
    const signedIn = connections.find(
      (connection) => connection.provider === provider && connection.kind === "plan" && connection.status === "ready",
    );
    if (!signedIn) return [];
    return [
      {
        provider,
        label: signedIn.label.slice(0, 100) || sharedPlanNames[provider],
        models: planModels(provider).map((model) => ({
          modelId: model.modelId,
          label: model.label,
          contextTokens: model.contextTokens,
          supportsEffort: model.efforts.length > 0,
          supportsImages: model.supportsImages,
        })),
      },
    ];
  });
}

const imageExtensions: Record<CodexRun["images"][number]["mime"], string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

export function macCodexHandler(options: {
  folder: string;
  env: () => NodeJS.ProcessEnv;
  relay: McpRelay;
}): ExecutorHandler {
  return {
    summary: (input) => {
      const run = CodexRun.safeParse(input);
      return run.success ? `codex ${run.data.variant} with ${run.data.modelId}` : null;
    },
    run: async (input, call) => {
      const run = CodexRun.safeParse(input);
      if (!run.success) throw new ExecutorRefused("invalid");
      const env = options.env();
      const executable = findExecutable("codex", env);
      if (!executable) throw new ExecutorRefused("unsupported");
      const cwd = join(options.folder, "codex", run.data.folder);
      mkdirSync(cwd, { recursive: true, mode: 0o700 });
      const images = run.data.images.map((image, index) => {
        const path = join(cwd, `image-${index}.${imageExtensions[image.mime]}`);
        writeFileSync(path, Buffer.from(image.base64, "base64"), { mode: 0o600 });
        return path;
      });
      const relay = run.data.bridge ? options.relay.open(run.data.bridge) : null;
      try {
        const lines = streamJsonLines(
          executable,
          codexRunArgs(run.data, { cwd, images, bridgeUrl: relay?.url ?? null }),
          {
            cwd,
            env: relay ? { ...env, POLEN_MCP_TOKEN: relay.token } : env,
            stdin: run.data.stdin,
            signal: call.signal,
          },
        );
        let next = await lines.next();
        while (!next.done) {
          call.emit({ line: next.value });
          next = await lines.next();
        }
        return { code: next.value.code, stderr: next.value.stderr.slice(-maxStderrChars) };
      } catch (error) {
        if (error instanceof ExecutorRefused) throw error;
        throw new ExecutorRefused(call.signal.aborted ? "cancelled" : "failed");
      } finally {
        relay?.close();
        for (const path of images) rmSync(path, { force: true });
      }
    },
  };
}

export function sharedPlans(list: () => Promise<ExecutorPlan[]>, everyMs = 60_000) {
  return {
    list,
    onChange: (listener: () => void) => {
      let last = "";
      const timer = setInterval(() => {
        void list()
          .then((plans) => {
            const now = JSON.stringify(plans);
            if (now === last) return;
            last = now;
            listener();
          })
          .catch(() => undefined);
      }, everyMs);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}
