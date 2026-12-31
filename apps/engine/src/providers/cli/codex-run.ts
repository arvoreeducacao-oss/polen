import { createHash } from "node:crypto";
import { z } from "zod";
import { bridgePathPattern, bridgePathOf, bridgedToolTimeoutMs } from "./claude-run.ts";
import { bridgeServerName } from "@polen/shared";

export const codexWithoutShell = ["--config", "features.shell_tool=false", "--config", "features.unified_exec=false"];

const bridgedToolTimeoutSeconds = Math.floor(bridgedToolTimeoutMs / 1000);

export const codexBridgedToolTimeout = `mcp_servers.${bridgeServerName}.tool_timeout_sec=${bridgedToolTimeoutSeconds}`;

const CodexImageMime = z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export const CodexRun = z.object({
  variant: z.enum(["chat", "code"]),
  modelId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,119}$/),
  effort: z.enum(["minimal", "low", "medium", "high"]).nullable(),
  folder: z.string().regex(/^[a-f0-9]{32}$/),
  resumeId: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/)
    .nullable(),
  stdin: z.string().max(20_000_000),
  images: z
    .array(
      z.object({
        mime: CodexImageMime,
        base64: z.string().max(20_000_000),
      }),
    )
    .max(10),
  bridge: z.object({ path: z.string().regex(bridgePathPattern), token: z.string().min(16).max(200) }).nullable(),
});
export type CodexRun = z.infer<typeof CodexRun>;

export type CodexRunEnd = { code: number; stderr: string };

export type CodexLauncher = (run: CodexRun, signal: AbortSignal) => AsyncGenerator<unknown, CodexRunEnd>;

export function codexRunFolder(conversationId: string): string {
  return createHash("sha256").update(conversationId).digest("hex").slice(0, 32);
}

export function codexRunEffort(effort: string | null): CodexRun["effort"] {
  if (!effort) return null;
  if (effort === "xhigh" || effort === "max") return "high";
  return effort === "minimal" || effort === "low" || effort === "medium" || effort === "high" ? effort : null;
}

export function codexRunArgs(
  run: CodexRun,
  place: { cwd: string; images: string[]; bridgeUrl: string | null },
): string[] {
  const servers = place.bridgeUrl
    ? `mcp_servers={ ${bridgeServerName} = { url = ${JSON.stringify(place.bridgeUrl)}, bearer_token_env_var = "POLEN_MCP_TOKEN", tool_timeout_sec = ${bridgedToolTimeoutSeconds} } }`
    : "mcp_servers={}";
  const base = [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--cd",
    place.cwd,
    "--sandbox",
    "read-only",
    ...codexWithoutShell,
    "--config",
    "tools.view_image=false",
    "--config",
    "tools.web_search=false",
    "--config",
    "notify=[]",
    "--config",
    'approval_policy="never"',
    "--config",
    servers,
    ...(run.modelId !== "default" ? ["--model", run.modelId] : []),
    ...(run.effort ? ["--config", `model_reasoning_effort="${run.effort}"`] : []),
    ...place.images.flatMap((path) => ["--image", path]),
  ];
  return run.resumeId ? [...base, "resume", run.resumeId, "-"] : [...base, "-"];
}

export function codexRunBridge(bridge: { url: string; token: string } | null): CodexRun["bridge"] {
  const path = bridge ? bridgePathOf(bridge.url) : null;
  return bridge && path ? { path, token: bridge.token } : null;
}

export function codexRunImages(
  blocks: readonly { type: string; mime?: string; base64?: string }[],
): CodexRun["images"] {
  const images: CodexRun["images"] = [];
  for (const block of blocks) {
    if (block.type !== "image" || !block.base64) continue;
    const mime = CodexImageMime.safeParse(block.mime);
    if (mime.success) images.push({ mime: mime.data, base64: block.base64 });
  }
  return images.slice(0, 10);
}
