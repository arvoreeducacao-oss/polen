import { modelDisplayName, type ModelSelection } from "@polen/shared";
import { useModels } from "../../lib/queries.ts";
import { sameModel } from "../composer/pick-model.ts";

export function firstLine(text: string): string | null {
  const line = text.split("\n").find((part) => part.trim());
  return line ? line.replace(/^\s*(#{1,6}|[-*•]|\d+[.)])\s+/, "").trim() : null;
}

export function useModelName(model: ModelSelection | null): string | null {
  const models = useModels().data?.models ?? [];
  if (!model) return null;
  const option = models.find((one) => sameModel(one, model));
  return option ? modelDisplayName(option.label, option.modelId) : model.modelId;
}
