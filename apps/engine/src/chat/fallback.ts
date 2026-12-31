import { modelTier, type Connection, type ModelOption, type ModelSelection } from "@polen/shared";

export function pickFallback(input: {
  currentConnectionId: string;
  currentModelId?: string;
  preferred: ModelSelection[];
  connections: Pick<Connection, "id" | "status">[];
  models: ModelOption[];
}): ModelOption | null {
  const ready = new Set(
    input.connections
      .filter((connection) => connection.id !== input.currentConnectionId && connection.status === "ready")
      .map((connection) => connection.id),
  );
  for (const selection of input.preferred) {
    if (!ready.has(selection.connectionId)) continue;
    const match = input.models.find(
      (model) => model.connectionId === selection.connectionId && model.modelId === selection.modelId,
    );
    if (match) return match;
  }
  const wantsStrong = input.currentModelId !== undefined && !isFast(input.currentModelId);
  const choices = input.connections.flatMap((connection) => {
    if (!ready.has(connection.id)) return [];
    const options = input.models.filter((model) => model.connectionId === connection.id);
    const strong = wantsStrong ? options.filter((model) => !isFast(model.modelId)) : [];
    const pool = strong.length > 0 ? strong : options;
    const chosen = pool.find((model) => model.recommended) ?? pool[0];
    return chosen ? [chosen] : [];
  });
  return (wantsStrong ? choices.find((model) => !isFast(model.modelId)) : undefined) ?? choices[0] ?? null;
}

function isFast(modelId: string): boolean {
  return modelTier(modelId) === "fast";
}
