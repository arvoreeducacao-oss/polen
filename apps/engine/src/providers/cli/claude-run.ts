import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { bridgeToolPermission, Effort } from "@polen/shared";
import { streamJsonLines, type RunOptions } from "./process.ts";

export const bridgePathPattern = /^\/(mcp\/turn|code-mcp)\/[A-Za-z0-9_-]{8,64}$/;

export const bridgedToolTimeoutMs = 2_147_483_647;

export const claudeBridgeEnv = {
  MCP_TOOL_TIMEOUT: String(bridgedToolTimeoutMs),
  CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: "0",
};

const ClaudeInputBlock = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("image"),
    source: z.object({
      type: z.literal("base64"),
      media_type: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
      data: z.base64(),
    }),
  }),
  z.object({
    type: z.literal("document"),
    title: z.string().max(4096),
    source: z.object({ type: z.literal("base64"), media_type: z.literal("application/pdf"), data: z.base64() }),
  }),
]);

const ClaudeUserMessage = z.object({
  type: z.literal("user"),
  message: z.object({
    role: z.literal("user"),
    content: z.union([z.string(), z.array(ClaudeInputBlock).min(1).max(10_000)]),
  }),
});

function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function claudeUserInput(stdin: string): string | null {
  const lines = stdin.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) return null;
  const messages: string[] = [];
  for (const line of lines) {
    const message = ClaudeUserMessage.safeParse(jsonOrNull(line));
    if (!message.success) return null;
    messages.push(`${JSON.stringify(message.data)}\n`);
  }
  return messages.join("");
}

const ClaudeInput = z
  .string()
  .max(20_000_000)
  .transform((stdin, context) => {
    const input = claudeUserInput(stdin);
    if (input !== null) return input;
    context.addIssue({ code: "custom", message: "only user messages with text, images and documents" });
    return z.NEVER;
  });

export const ClaudeRun = z.object({
  variant: z.enum(["chat", "code"]),
  modelId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,119}$/),
  effort: Effort.nullable(),
  system: z.string().max(400_000),
  sessionId: z.uuid(),
  resume: z.boolean(),
  stdin: ClaudeInput,
  bridge: z.object({ path: z.string().regex(bridgePathPattern), token: z.string().min(16).max(200) }).nullable(),
});
export type ClaudeRun = z.infer<typeof ClaudeRun>;

export type ClaudeRunEnd = { code: number; stderr: string };

export type ClaudeLauncher = (run: ClaudeRun, signal: AbortSignal) => AsyncGenerator<unknown, ClaudeRunEnd>;

export function bridgePathOf(url: string): string | null {
  try {
    const path = new URL(url).pathname;
    return bridgePathPattern.test(path) ? path : null;
  } catch {
    return null;
  }
}

export function claudeRunArgs(run: ClaudeRun, mcpConfigPath: string | null): string[] {
  return [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--model",
    run.modelId,
    ...(run.effort ? ["--effort", run.effort] : []),
    "--tools",
    "",
    ...(mcpConfigPath ? ["--allowedTools", bridgeToolPermission] : []),
    run.variant === "code" ? "--append-system-prompt" : "--system-prompt",
    run.system,
    ...(mcpConfigPath ? ["--mcp-config", mcpConfigPath] : []),
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--permission-mode",
    "dontAsk",
    ...(run.resume ? ["--resume", run.sessionId] : ["--session-id", run.sessionId]),
  ];
}

export const longestSystemPromptArgBytes = 24_000;

const systemPromptFlags = new Set(["--system-prompt", "--append-system-prompt"]);

export function longSystemPromptInFile(args: string[], path: string): string[] {
  const flag = args.findIndex((argument) => systemPromptFlags.has(argument));
  const prompt = flag < 0 ? undefined : args[flag + 1];
  if (prompt === undefined || Buffer.byteLength(prompt) <= longestSystemPromptArgBytes) return args;
  writeFileSync(path, prompt, { mode: 0o600 });
  return [...args.slice(0, flag), `${args[flag]}-file`, path, ...args.slice(flag + 2)];
}

export async function* runClaude(
  executable: string,
  args: string[],
  options: RunOptions & { systemPromptFolder: string },
): AsyncGenerator<unknown, ClaudeRunEnd> {
  const { systemPromptFolder, ...run } = options;
  const systemPromptPath = join(systemPromptFolder, `polen-system-prompt-${randomUUID()}.txt`);
  try {
    return yield* streamJsonLines(executable, longSystemPromptInFile(args, systemPromptPath), run);
  } finally {
    rmSync(systemPromptPath, { force: true });
  }
}
