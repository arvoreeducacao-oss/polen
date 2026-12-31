import type { Memory, MemoryScope } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

export const maxMemoryChars = 1000;

export const scopeLabels: Record<MemoryScope, MessageKey> = {
  everywhere: "memory.scopeEverywhere",
  code: "memory.scopeCode",
  project: "memory.scopeProject",
};

export function scopeChoices(memory: Pick<Memory, "scope"> | null): MemoryScope[] {
  return memory?.scope === "project" ? ["everywhere", "code", "project"] : ["everywhere", "code"];
}

export function memoryFacts({ source, layer, scope }: Pick<Memory, "source" | "layer" | "scope">): MessageKey[] {
  if (source !== "agent") return [scopeLabels[scope]];
  const origin: MessageKey = layer === "pending" ? "memory.pending" : "memory.fromAgent";
  return scope === "everywhere" ? [origin] : [origin, scopeLabels[scope]];
}
