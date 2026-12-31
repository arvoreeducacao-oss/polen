import { join } from "node:path";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import type { CliSessionStore } from "../../../providers/types.ts";
import type { ToolBridge } from "../../../tools/bridge.ts";
import type { AgentConsole } from "../agent-console.ts";
import type { CodeGate } from "../gate.ts";
import type { CodeSessionRow } from "../schema.ts";

export type EngineDeps = {
  session: (conversationId: string) => Promise<CodeSessionRow | null>;
  prepareChange?: (conversationId: string) => Promise<CodeSessionRow | null>;
  gate: CodeGate;
  console: AgentConsole;
  bridge: ToolBridge;
  baseUrl: () => string;
  dataDir: string;
  cliSessions: CliSessionStore;
  env: () => NodeJS.ProcessEnv;
  extraTools: (conversationId: string, ownTools: boolean) => ToolHandler[];
  remote?: boolean;
};

export function emptyCliFolder(dataDir: string, conversationId: string): string {
  return join(dataDir, "code", "cli", conversationId);
}

export function mergeTools(primary: ToolHandler[], secondary: ToolHandler[]): ToolHandler[] {
  const seen = new Set(primary.map((tool) => tool.definition.name));
  return [...primary, ...secondary.filter((tool) => !seen.has(tool.definition.name))];
}
