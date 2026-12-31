import type { AiJobs, ModelOption, ModelSelection } from "@polen/shared";

export function chosenChatModel(models: ModelOption[], jobs: AiJobs | undefined): ModelSelection | null {
  const chosen = jobs?.chat;
  if (!chosen) return null;
  const available = models.some(
    (model) => model.connectionId === chosen.connectionId && model.modelId === chosen.modelId,
  );
  return available ? { connectionId: chosen.connectionId, modelId: chosen.modelId } : null;
}
