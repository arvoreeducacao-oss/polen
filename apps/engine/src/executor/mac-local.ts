import { z } from "zod";
import { executorLocalProviders, type ExecutorPlan, type ModelOption } from "@polen/shared";
import { ExecutorRefused, type ExecutorHandler } from "./client.ts";

export const LocalModelCall = z.object({
  provider: z.enum(executorLocalProviders),
  request: z.enum(["models", "chat"]),
  body: z.string().max(20_000_000).nullable(),
});
export type LocalModelCall = z.infer<typeof LocalModelCall>;

export type LocalServer = {
  id: string;
  provider: string;
  kind: string;
  status: string;
  label: string;
  baseUrl: string | null;
};

const maxAnswerBytes = 50 * 1024 * 1024;
const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1"]);
const localNames: Record<(typeof executorLocalProviders)[number], string> = { ollama: "Ollama", lmstudio: "LM Studio" };

export function loopbackBase(baseUrl: string | null): URL | null {
  if (!baseUrl) return null;
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!loopbackHosts.has(url.hostname.replace(/^\[|\]$/g, ""))) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

function serverFor(servers: LocalServer[], provider: string): LocalServer | null {
  return (
    servers.find(
      (server) =>
        server.provider === provider &&
        server.kind === "local" &&
        server.status === "ready" &&
        loopbackBase(server.baseUrl) !== null,
    ) ?? null
  );
}

export function macLocalPlans(servers: LocalServer[], models: ModelOption[]): ExecutorPlan[] {
  return executorLocalProviders.flatMap((provider) => {
    const server = serverFor(servers, provider);
    if (!server) return [];
    const offered = models
      .filter((model) => model.connectionId === server.id && model.modelId.length <= 120)
      .slice(0, 50)
      .map((model) => ({
        modelId: model.modelId,
        label: model.label.slice(0, 200) || model.modelId,
        contextTokens: model.contextTokens,
        supportsEffort: model.efforts.length > 0,
        supportsImages: model.supportsImages,
      }));
    if (offered.length === 0) return [];
    return [{ provider, label: server.label.slice(0, 100) || localNames[provider], models: offered }];
  });
}

function isJsonObject(body: string | null): boolean {
  if (body === null) return false;
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

export function macLocalHandler(options: {
  servers: () => Promise<LocalServer[]>;
  fetch?: typeof fetch;
}): ExecutorHandler {
  const send = options.fetch ?? fetch;
  return {
    summary: (input) => {
      const parsed = LocalModelCall.safeParse(input);
      return parsed.success ? `${parsed.data.provider} ${parsed.data.request}` : null;
    },
    run: async (input, call) => {
      const parsed = LocalModelCall.safeParse(input);
      if (!parsed.success) throw new ExecutorRefused("invalid");
      const server = serverFor(await options.servers(), parsed.data.provider);
      const base = server ? loopbackBase(server.baseUrl) : null;
      if (!base) throw new ExecutorRefused("unsupported");
      const chat = parsed.data.request === "chat";
      if (chat && !isJsonObject(parsed.data.body)) throw new ExecutorRefused("invalid");
      const target = new URL(`${base.pathname.replace(/\/+$/, "")}/${chat ? "chat/completions" : "models"}`, base);
      const response = await send(target, {
        method: chat ? "POST" : "GET",
        headers: chat ? { "content-type": "application/json" } : {},
        ...(chat && parsed.data.body !== null ? { body: parsed.data.body } : {}),
        redirect: "manual",
        signal: call.signal,
      }).catch(() => {
        throw new ExecutorRefused(call.signal.aborted ? "cancelled" : "failed");
      });
      call.emit({
        type: "head",
        status: response.status,
        contentType: response.headers.get("content-type")?.slice(0, 200) ?? "application/json",
      });
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let total = 0;
      try {
        for (;;) {
          const next = await reader?.read();
          if (!next || next.done) break;
          total += next.value.byteLength;
          if (total > maxAnswerBytes) throw new ExecutorRefused("failed");
          const data = decoder.decode(next.value, { stream: true });
          if (data) call.emit({ type: "chunk", data });
        }
      } catch (error) {
        if (error instanceof ExecutorRefused) throw error;
        throw new ExecutorRefused(call.signal.aborted ? "cancelled" : "failed");
      } finally {
        await reader?.cancel().catch(() => undefined);
      }
      const rest = decoder.decode();
      if (rest) call.emit({ type: "chunk", data: rest });
      return { bytes: total };
    },
  };
}
