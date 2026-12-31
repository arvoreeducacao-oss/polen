import { useMemo } from "react";
import type { CodeEngine, CodeRunsOn, CompanyCodeAgent, CompanyPolicies } from "@polen/shared";
import { useCompanyMe } from "../company/queries.ts";

export type CompanyCodeRules = CompanyPolicies["code"];
export type FolderBlock = "place" | "agents" | null;

export function companyAgent(engine: CodeEngine): CompanyCodeAgent {
  return engine === "moss_agent" ? "moss" : engine;
}

export function engineBlocked(rules: CompanyCodeRules | null, engine: CodeEngine): boolean {
  return rules ? !rules.agents.includes(companyAgent(engine)) : false;
}

export function placeBlocked(rules: CompanyCodeRules | null, place: CodeRunsOn): boolean {
  if (!rules) return false;
  return place === "cloud" ? !rules.where.cloud : !rules.where.computer;
}

export function folderBlock(rules: CompanyCodeRules | null, place: CodeRunsOn): FolderBlock {
  if (placeBlocked(rules, place)) return "place";
  if (rules && rules.agents.length === 0) return "agents";
  return null;
}

export function useCompanyCode() {
  const me = useCompanyMe();
  return useMemo(() => {
    const rules = me.data?.policies.code ?? null;
    return {
      company: me.data?.company.name ?? "",
      engineBlocked: (engine: CodeEngine) => engineBlocked(rules, engine),
      placeBlocked: (place: CodeRunsOn) => placeBlocked(rules, place),
      folderBlock: (place: CodeRunsOn) => folderBlock(rules, place),
    };
  }, [me.data]);
}
