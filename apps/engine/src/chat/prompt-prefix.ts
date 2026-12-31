import { createHash } from "node:crypto";
import type { ProviderTool } from "../providers/types.ts";

export const prefixReuseMs = 5 * 60_000;
const maxConversations = 200;

export type PromptPrefix = {
  model: string;
  effort: string | null;
  webSearch: boolean;
  system: string;
  tools: ProviderTool[];
};

export type PrefixPart = "effort" | "web_search" | "instructions" | "tools";

type Seen = { model: string; effort: string | null; webSearch: boolean; system: string; tools: string; at: number };

function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export class PromptPrefixes {
  private readonly seen = new Map<string, Seen>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  changes(conversationId: string, prefix: PromptPrefix): PrefixPart[] {
    const current: Seen = {
      model: prefix.model,
      effort: prefix.effort,
      webSearch: prefix.webSearch,
      system: digest(prefix.system),
      tools: digest(JSON.stringify(prefix.tools)),
      at: this.now(),
    };
    const key = `${conversationId}:${prefix.model}`;
    const previous = this.seen.get(key);
    this.seen.delete(key);
    this.seen.set(key, current);
    if (this.seen.size > maxConversations) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    if (!previous || current.at - previous.at >= prefixReuseMs) return [];
    const parts: PrefixPart[] = [];
    if (previous.effort !== current.effort) parts.push("effort");
    if (previous.webSearch !== current.webSearch) parts.push("web_search");
    if (previous.system !== current.system) parts.push("instructions");
    if (previous.tools !== current.tools) parts.push("tools");
    return parts;
  }
}
