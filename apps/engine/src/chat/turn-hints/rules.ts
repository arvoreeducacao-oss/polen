import {
  bridgeToolName,
  maxHintsPerTurn,
  type MessagePart,
  type ToolFix,
  type ToolStatus,
  type TurnHint,
  type TurnHintCode,
  userBrowserSetupToolName,
  userBrowserToolPrefix,
} from "@polen/shared";
import { connectorForSite, type ConnectedConnector } from "./connector-sites.ts";

export type TurnTool = { name: string; label: string | null; status: ToolStatus; url: string | null };

export type TurnFacts = {
  durationMs: number;
  modelCalls: number | null;
  tools: readonly TurnTool[];
  approvalWaitsMs: readonly number[];
  connectors: readonly ConnectedConnector[];
  fired: ReadonlySet<TurnHintCode>;
};

export const longTurnMs = 60_000;
export const longTurnModelCalls = 5;
export const browserUsesBeforeConnectorHint = 3;
export const approvalWaitBeforeHintMs = 5 * 60_000;
export const failuresBeforeHint = 3;

function plainName(name: string): string {
  return bridgeToolName(name);
}

function isUserBrowserTool(name: string): boolean {
  return name.startsWith(userBrowserToolPrefix);
}

function isBrowserTool(name: string): boolean {
  if (name === userBrowserSetupToolName) return false;
  return name === "browser" || isUserBrowserTool(name) || /(?:^|__)browser_[a-z_]+$/.test(name);
}

function urlOf(input: unknown): string | null {
  if (typeof input !== "object" || input === null || !("url" in input)) return null;
  return typeof input.url === "string" ? input.url : null;
}

function parseSite(url: string | null): URL | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}

export function turnToolsOf(parts: readonly MessagePart[]): TurnTool[] {
  return parts.flatMap((part) =>
    part.type === "tool"
      ? [{ name: plainName(part.name), label: part.label ?? null, status: part.status, url: urlOf(part.input) }]
      : [],
  );
}

export function isLongTurn(facts: Pick<TurnFacts, "durationMs" | "modelCalls">): boolean {
  return facts.durationMs >= longTurnMs || (facts.modelCalls ?? 0) >= longTurnModelCalls;
}

function mostCounted<T>(counts: Map<string, { count: number; value: T }>, minimum: number): T | null {
  let best: { count: number; value: T } | null = null;
  for (const entry of counts.values()) if (entry.count >= minimum && (!best || entry.count > best.count)) best = entry;
  return best?.value ?? null;
}

function useConnectorRule(facts: TurnFacts): TurnHint | null {
  const counts = new Map<string, { count: number; value: { connector: string; site: string; uses: number } }>();
  let current: URL | null = null;
  for (const tool of facts.tools) {
    if (!isBrowserTool(tool.name)) continue;
    current = parseSite(tool.url) ?? current;
    if (!current) continue;
    const connector = connectorForSite(current, facts.connectors);
    if (!connector) continue;
    const site = current.host.toLowerCase();
    const key = `${connector.name}\u0000${site}`;
    const entry = counts.get(key) ?? { count: 0, value: { connector: connector.name, site, uses: 0 } };
    entry.count += 1;
    entry.value.uses = entry.count;
    counts.set(key, entry);
  }
  const found = mostCounted(counts, browserUsesBeforeConnectorHint);
  return found ? { code: "use_connector", ...found } : null;
}

function approvalWaitRule(facts: TurnFacts): TurnHint | null {
  const longest = Math.max(0, ...facts.approvalWaitsMs);
  if (longest < approvalWaitBeforeHintMs) return null;
  return { code: "approval_wait", minutes: Math.floor(longest / 60_000) };
}

function fixFor(tool: TurnTool): ToolFix {
  if (isUserBrowserTool(tool.name)) return "user_browser";
  if (isBrowserTool(tool.name)) return "browser";
  if (tool.label) return "connector";
  return "other";
}

function toolFailingRule(facts: TurnFacts): TurnHint | null {
  const counts = new Map<string, { count: number; value: TurnTool }>();
  for (const tool of facts.tools) {
    if (tool.status !== "error") continue;
    const entry = counts.get(tool.name) ?? { count: 0, value: tool };
    entry.count += 1;
    counts.set(tool.name, entry);
  }
  const failing = mostCounted(counts, failuresBeforeHint);
  if (!failing) return null;
  return {
    code: "tool_failing",
    tool: (failing.label ?? failing.name).slice(0, 200),
    failures: counts.get(failing.name)?.count ?? 0,
    fix: fixFor(failing),
  };
}

const rules: readonly { code: TurnHintCode; evaluate: (facts: TurnFacts) => TurnHint | null }[] = [
  { code: "use_connector", evaluate: useConnectorRule },
  { code: "approval_wait", evaluate: approvalWaitRule },
  { code: "tool_failing", evaluate: toolFailingRule },
];

export function turnHints(facts: TurnFacts): TurnHint[] {
  if (!isLongTurn(facts)) return [];
  const hints: TurnHint[] = [];
  for (const rule of rules) {
    if (hints.length >= maxHintsPerTurn) break;
    if (facts.fired.has(rule.code)) continue;
    const hint = rule.evaluate(facts);
    if (hint) hints.push(hint);
  }
  return hints;
}
