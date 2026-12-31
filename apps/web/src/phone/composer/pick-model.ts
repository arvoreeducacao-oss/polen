import { isAuto, type Effort, type ModelOption } from "@polen/shared";
import type { PickerValue } from "../../components/model-picker.tsx";

export function sameModel(
  a: { connectionId: string; modelId: string } | null | undefined,
  b: { connectionId: string; modelId: string } | null | undefined,
): boolean {
  return Boolean(a && b && a.connectionId === b.connectionId && a.modelId === b.modelId);
}

export function withModel(value: PickerValue, option: ModelOption): PickerValue {
  const effort: Effort | null = value.effort && option.efforts.includes(value.effort) ? value.effort : null;
  return { ...value, model: { connectionId: option.connectionId, modelId: option.modelId }, effort };
}

export function withComparison(value: PickerValue, option: ModelOption): PickerValue {
  return { ...value, compareWith: { connectionId: option.connectionId, modelId: option.modelId } };
}

export function chosenModel(models: readonly ModelOption[], value: PickerValue["model"]): ModelOption | undefined {
  if (isAuto(value)) return undefined;
  return models.find((option) => sameModel(option, value));
}
