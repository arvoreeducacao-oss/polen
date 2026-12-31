import { companyCodeAgents, type CompanyCodeAgent } from "@polen/shared";

const standardRetention = [30, 90, 180, 365, 730, 1825];

export function retentionChoices(current: number | null): (number | null)[] {
  const days =
    current !== null && !standardRetention.includes(current) ? [...standardRetention, current] : standardRetention;
  return [...[...days].sort((a, b) => a - b), null];
}

export function toggleAgent(agents: CompanyCodeAgent[], agent: CompanyCodeAgent): CompanyCodeAgent[] {
  const next = agents.includes(agent) ? agents.filter((item) => item !== agent) : [...agents, agent];
  if (next.length === 0) return agents;
  return companyCodeAgents.filter((item) => next.includes(item));
}

export type WherePlace = "computer" | "cloud";

export function wherePlaces(where: Record<WherePlace, boolean>): WherePlace[] {
  return (["computer", "cloud"] as const).filter((place) => where[place]);
}

export function retentionValue(days: number | null): string {
  return days === null ? "forever" : String(days);
}
