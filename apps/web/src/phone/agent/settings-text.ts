import type { AgentPostPlace, PersonalAgentState } from "@polen/shared";

const dollar = 1_000_000;

function money(locale: string, micros: number): string {
  const whole = micros % dollar === 0;
  const digits = whole ? 0 : 2;
  return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
    micros / dollar,
  );
}

export function spendText(
  agent: Pick<PersonalAgentState, "spentMicros" | "capMicros">,
  locale: string,
): { spent: string; cap: string } {
  return { spent: money(locale, agent.spentMicros), cap: money(locale, agent.capMicros) };
}

export function spendShare(agent: Pick<PersonalAgentState, "spentMicros" | "capMicros">): number {
  if (agent.capMicros <= 0) return 0;
  return Math.min(100, Math.round((agent.spentMicros / agent.capMicros) * 100));
}

export function placeName(place: Pick<AgentPostPlace, "name" | "channelId">): string {
  return place.name ? `#${place.name}` : place.channelId;
}

export function hourOptions(choices: readonly number[], current: number): number[] {
  return [...new Set([...choices, current])].sort((a, b) => a - b);
}
