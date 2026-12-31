import type { Hono } from "hono";
import { z } from "zod";
import {
  ExecutorPlanProvider,
  executorOps,
  isExecutorLocalProvider,
  type ExecutorLocalProvider,
  type ExecutorOp,
  type ExecutorRefusal,
} from "@polen/shared";
import type { ConnectionRow, DesktopConnections } from "../connections/service.ts";
import { ClaudeCodeAdapter } from "../providers/cli/claude-code.ts";
import { bridgePathPattern, type ClaudeLauncher, type ClaudeRun } from "../providers/cli/claude-run.ts";
import { CodexAdapter } from "../providers/cli/codex.ts";
import type { CodexLauncher, CodexRun } from "../providers/cli/codex-run.ts";
import { OpenAiCompatibleAdapter } from "../providers/openai-compatible.ts";
import { ProviderError } from "../providers/types.ts";
import type { ExecutorHub, ExecutorOutcome } from "./hub.ts";

const desktopConnectionPattern = /^mac:(dev_[a-z0-9]{16}):(claude_code|codex|ollama|lmstudio)$/;

export function desktopConnectionId(deviceId: string, provider: ExecutorPlanProvider): string {
  return `mac:${deviceId}:${provider}`;
}

export function desktopConnectionOf(id: string): { deviceId: string; provider: ExecutorPlanProvider } | null {
  const match = desktopConnectionPattern.exec(id);
  const provider = ExecutorPlanProvider.safeParse(match?.[2]);
  if (!match?.[1] || !provider.success) return null;
  return { deviceId: match[1], provider: provider.data };
}

const desktopPositionBase = 20_000;

export function desktopPlanRows(hub: ExecutorHub): ConnectionRow[] {
  return hub.desktops().flatMap((desktop, index) =>
    desktop.plans.map((plan) => ({
      id: desktopConnectionId(desktop.id, plan.provider),
      provider: plan.provider,
      kind: isExecutorLocalProvider(plan.provider) ? ("local" as const) : ("plan" as const),
      label: plan.label,
      baseUrl: null,
      account: desktop.name,
      status: "ready" as const,
      errorCode: null,
      limitResetsAt: null,
      usageWindow: null,
      position: desktopPositionBase + index,
      modelsJson: JSON.stringify(
        plan.models.map((model) => ({ ...model, inputPerMillionUsd: null, outputPerMillionUsd: null })),
      ),
      createdAt: desktop.connectedAt,
    })),
  );
}

const Line = z.object({ line: z.unknown() });
const End = z.object({ code: z.number().int(), stderr: z.string() });

function providerErrorOf(refusal: ExecutorRefusal): ProviderError {
  if (refusal === "cancelled") return new ProviderError("aborted");
  if (refusal === "unsupported") return new ProviderError("cli_missing");
  if (refusal === "gone" || refusal === "turned_off" || refusal === "timed_out")
    return new ProviderError("unreachable");
  return new ProviderError("unknown", { detail: `the computer refused the run (${refusal})` });
}

type CliRunEnd = { code: number; stderr: string };

function macCliLauncher<Run extends ClaudeRun | CodexRun>(
  hub: ExecutorHub,
  deviceId: string,
  op: ExecutorOp,
): (run: Run, signal: AbortSignal) => AsyncGenerator<unknown, CliRunEnd> {
  return async function* launch(run, signal): AsyncGenerator<unknown, CliRunEnd> {
    const lines: unknown[] = [];
    let wake: (() => void) | null = null;
    const ended: { outcome: ExecutorOutcome | null } = { outcome: null };
    const session = hub.open(deviceId, op, run, {
      signal,
      timeoutMs: null,
      onEvent: (data) => {
        const parsed = Line.safeParse(data);
        if (!parsed.success) return;
        lines.push(parsed.data.line);
        wake?.();
      },
    });
    void session.done.then((settled) => {
      ended.outcome = settled;
      wake?.();
    });
    try {
      for (;;) {
        while (lines.length > 0) yield lines.shift();
        if (ended.outcome) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = null;
      }
      while (lines.length > 0) yield lines.shift();
      const settled: ExecutorOutcome = ended.outcome ?? { ok: false, refusal: "failed" };
      if (!settled.ok) throw providerErrorOf(settled.refusal);
      const end = End.safeParse(settled.value);
      return end.success ? end.data : { code: 1, stderr: "" };
    } finally {
      if (!ended.outcome) session.cancel();
    }
  };
}

export function macClaudeLauncher(hub: ExecutorHub, deviceId: string): ClaudeLauncher {
  return macCliLauncher<ClaudeRun>(hub, deviceId, executorOps.claude);
}

export function macCodexLauncher(hub: ExecutorHub, deviceId: string): CodexLauncher {
  return macCliLauncher<CodexRun>(hub, deviceId, executorOps.codex);
}

const LocalHead = z.object({
  type: z.literal("head"),
  status: z.number().int().min(100).max(599),
  contentType: z.string().max(200),
});
const LocalChunk = z.object({ type: z.literal("chunk"), data: z.string() });

function requestBody(body: RequestInit["body"]): string | null {
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  return null;
}

export function macLocalFetch(hub: ExecutorHub, deviceId: string, provider: ExecutorLocalProvider): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const request = url.pathname.endsWith("/chat/completions")
      ? "chat"
      : url.pathname.endsWith("/models")
        ? "models"
        : null;
    if (!request) return Response.json({ error: "not_found" }, { status: 404 });
    const encoder = new TextEncoder();
    const sink: { controller: ReadableStreamDefaultController<Uint8Array> | null } = { controller: null };
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        sink.controller = controller;
      },
    });
    return new Promise<Response>((resolve, reject) => {
      const answered = { head: false };
      const session = hub.open(
        deviceId,
        executorOps.local,
        { provider, request, body: request === "chat" ? requestBody(init?.body) : null },
        {
          timeoutMs: request === "models" ? 30_000 : null,
          ...(init?.signal ? { signal: init.signal } : {}),
          onEvent: (data) => {
            const head = LocalHead.safeParse(data);
            if (head.success && !answered.head) {
              answered.head = true;
              resolve(
                new Response(body, { status: head.data.status, headers: { "content-type": head.data.contentType } }),
              );
              return;
            }
            const chunk = LocalChunk.safeParse(data);
            if (chunk.success) sink.controller?.enqueue(encoder.encode(chunk.data.data));
          },
        },
      );
      void session.done.then((outcome) => {
        if (!answered.head) {
          reject(providerErrorOf(outcome.ok ? "failed" : outcome.refusal));
          return;
        }
        if (outcome.ok) sink.controller?.close();
        else sink.controller?.error(providerErrorOf(outcome.refusal));
      });
    });
  };
}

export function desktopConnections(hub: ExecutorHub): DesktopConnections {
  return {
    owns: (id) => desktopConnectionOf(id) !== null,
    rows: () => desktopPlanRows(hub),
    adapter: (id, shared) => {
      const ref = desktopConnectionOf(id);
      if (!ref) return null;
      const common = {
        connectionId: id,
        workRoot: shared.workRoot,
        sessions: shared.sessions,
        reachable: () => hub.connected(ref.deviceId),
      };
      if (isExecutorLocalProvider(ref.provider)) {
        return new OpenAiCompatibleAdapter({
          provider: ref.provider,
          apiKey: null,
          baseUrl: "http://mac.invalid/v1",
          fetch: macLocalFetch(hub, ref.deviceId, ref.provider),
        });
      }
      return ref.provider === "codex"
        ? new CodexAdapter({ ...common, launcher: macCodexLauncher(hub, ref.deviceId) })
        : new ClaudeCodeAdapter({ ...common, launcher: macClaudeLauncher(hub, ref.deviceId) });
    },
  };
}

const ToolCall = z.object({
  path: z.string().regex(bridgePathPattern),
  token: z.string().min(16).max(200),
  body: z.string().max(10_000_000),
});

export async function relayToolCall(bridges: Hono, input: unknown): Promise<unknown> {
  const call = ToolCall.parse(input);
  const response = await bridges.request(`http://engine.internal${call.path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${call.token}`, "content-type": "application/json" },
    body: call.body,
  });
  return {
    status: response.status,
    contentType: response.headers.get("content-type") ?? "application/json",
    body: await response.text(),
  };
}
