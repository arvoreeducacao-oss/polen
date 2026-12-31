import { autoSelection, fitsAnAgent, type ModelOption, type ModelSelection, type MyCompany } from "@polen/shared";
import { companyConnectionId } from "../company/adapter.ts";

export function agentChatModel(
  company: (Pick<MyCompany, "agentModel"> & Partial<Pick<MyCompany, "autonomous">>) | null,
  models: readonly (Pick<ModelOption, "connectionId" | "modelId"> & Partial<Pick<ModelOption, "contextTokens">>)[],
): ModelSelection | null {
  const auto = company?.autonomous === true ? { ...autoSelection } : null;
  const pinned = company?.agentModel;
  if (!pinned) return auto;
  const connectionId = companyConnectionId(pinned.connectionId);
  const offered = models.find((model) => model.connectionId === connectionId && model.modelId === pinned.modelId);
  return offered && fitsAnAgent(offered) ? { connectionId, modelId: pinned.modelId } : auto;
}
