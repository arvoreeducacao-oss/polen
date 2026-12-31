export const agentParts = ["where", "skills", "folder", "tools", "computer", "api", "team"] as const;

export type AgentPart = (typeof agentParts)[number];

export const companyAgentsPath = "/agents/company";

export function agentPath(slug: string): string {
  return `/agents/${encodeURIComponent(slug)}`;
}

export function agentPartPath(slug: string, part: AgentPart | "prompt" | "history"): string {
  return `${agentPath(slug)}/${part}`;
}
