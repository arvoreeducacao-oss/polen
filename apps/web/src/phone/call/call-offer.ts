import type { PersonalAgentState } from "@polen/shared";

const offeredKey = "polen.agent-may-call";

function wasOffered(): boolean {
  try {
    return window.localStorage.getItem(offeredKey) !== null;
  } catch {
    return true;
  }
}

export function keepOffered(): void {
  try {
    window.localStorage.setItem(offeredKey, "1");
  } catch {
    return;
  }
}

export function offersToCall(agent: PersonalAgentState | undefined): boolean {
  return agent !== undefined && !agent.calls.enabled && !wasOffered();
}
