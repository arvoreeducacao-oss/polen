import { isAuto, type Connection, type ModelOption, type ModelSelection, type NewChatModel } from "@polen/shared";
import { pickFallback } from "./fallback.ts";

export const lastChatModelKey = "last_chat_model";

const usableStatuses = new Set<Connection["status"]>(["ready", "checking"]);

export function newChatModel(input: {
  remembered: ModelSelection | null;
  chatJob: ModelSelection | null;
  connections: Pick<Connection, "id" | "status">[];
  models: ModelOption[];
}): NewChatModel {
  const optionOf = (selection: ModelSelection) =>
    input.models.find((model) => model.connectionId === selection.connectionId && model.modelId === selection.modelId);
  const connectionOf = (selection: ModelSelection) =>
    input.connections.find((connection) => connection.id === selection.connectionId);
  const usable = (selection: ModelSelection) => {
    if (isAuto(selection)) return input.models.length > 0;
    const connection = connectionOf(selection);
    return connection !== undefined && usableStatuses.has(connection.status) && optionOf(selection) !== undefined;
  };
  const preferred = input.chatJob && usable(input.chatJob) ? [input.chatJob] : [];
  const wanted = input.remembered ?? input.chatJob;
  if (wanted && usable(wanted)) return { selection: wanted, replaced: null };

  const nextInOrder =
    (wanted && !isAuto(wanted)
      ? pickFallback({
          currentConnectionId: wanted.connectionId,
          preferred,
          connections: input.connections,
          models: input.models,
        })
      : null) ??
    pickFallback({ currentConnectionId: "", preferred, connections: input.connections, models: input.models }) ??
    input.models.find((model) => model.recommended) ??
    input.models[0] ??
    null;
  const selection = nextInOrder ? { connectionId: nextInOrder.connectionId, modelId: nextInOrder.modelId } : null;
  if (!wanted || !selection || isAuto(wanted)) return { selection, replaced: null };
  return {
    selection,
    replaced: {
      connectionId: wanted.connectionId,
      modelId: wanted.modelId,
      label: optionOf(wanted)?.label ?? wanted.modelId,
      reason: connectionOf(wanted)?.status === "limited" ? "limited" : "unavailable",
    },
  };
}
