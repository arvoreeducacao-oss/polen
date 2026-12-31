import {
  openBring,
  personChoices,
  taskKinds,
  type AiJobs,
  type AutoPolicy,
  type MyCompany,
  type SpendState,
  type TaskChoices,
} from "@polen/shared";
import { companyConnectionId } from "../../../company/adapter.ts";

export function companyTaskChoices(company: MyCompany | null): TaskChoices {
  const choices: TaskChoices = {};
  for (const kind of taskKinds) {
    const choice = company?.aiTasks?.[kind];
    if (choice) choices[kind] = { connectionId: companyConnectionId(choice.connectionId), modelId: choice.modelId };
  }
  return choices;
}

export function autoPolicy(input: { jobs: AiJobs; company: MyCompany | null }): AutoPolicy {
  return {
    company: companyTaskChoices(input.company),
    person: personChoices(input.jobs),
    bring: input.company?.policies.bring ?? openBring,
  };
}

export function withCompanySpend(states: Map<string, SpendState>, company: MyCompany | null): Map<string, SpendState> {
  if (!company || company.limit.state !== "warning") return states;
  for (const connection of company.connections) states.set(companyConnectionId(connection.id), "warning");
  return states;
}
