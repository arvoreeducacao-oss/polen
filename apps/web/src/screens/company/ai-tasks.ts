import {
  defaultTier,
  guessModelKind,
  taskKinds,
  type CompanyModelRule,
  type CompanyTaskModel,
  type CompanyTaskModels,
  type ModelTier,
  type TaskKind,
} from "@polen/shared";

export const automaticChoice = "automatic";

export function choiceValue(model: CompanyTaskModel | undefined): string {
  return model ? `${model.connectionId}:${model.modelId}` : automaticChoice;
}

export function choiceModel(value: string): CompanyTaskModel | null {
  const split = value.indexOf(":");
  if (value === automaticChoice || split <= 0) return null;
  return { connectionId: value.slice(0, split), modelId: value.slice(split + 1) };
}

export type ChatModelGroup = { connectionId: string; models: { value: string; label: string }[] };

export function chatModelGroups(rows: readonly CompanyModelRule[]): ChatModelGroup[] {
  const groups: ChatModelGroup[] = [];
  for (const row of rows) {
    if (row.kind !== "model" || !row.connectionId || !row.modelId) continue;
    if ((row.modelKind ?? guessModelKind(row.modelId)) !== "chat") continue;
    let group = groups.find((item) => item.connectionId === row.connectionId);
    if (!group) {
      group = { connectionId: row.connectionId, models: [] };
      groups.push(group);
    }
    group.models.push({
      value: choiceValue({ connectionId: row.connectionId, modelId: row.modelId }),
      label: row.label,
    });
  }
  return groups;
}

export type AiTaskRow = { kind: TaskKind; tier: ModelTier; value: string };

export function aiTaskRows(tasks: CompanyTaskModels): AiTaskRow[] {
  return taskKinds.map((kind) => ({ kind, tier: defaultTier(kind), value: choiceValue(tasks[kind]) }));
}
