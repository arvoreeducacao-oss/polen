import type { AgentDone, AgentUpcoming } from "@polen/shared";
import type { Glance } from "./subject-glance.ts";

export type WorkStep =
  | { id: string; state: "did"; text: string }
  | { id: string; state: "now"; text: string; progress: Glance["progress"] }
  | { id: string; state: "next"; item: AgentUpcoming };

const shownDone = 3;
const shownNext = 5;

export function nextSteps(upcoming: AgentUpcoming[]): WorkStep[] {
  return [...upcoming]
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(0, shownNext)
    .map((item) => ({ id: `${item.at}-${item.title}`, state: "next", item }));
}

export function workSteps(input: { done: AgentDone[]; glance: Glance; upcoming: AgentUpcoming[] }): WorkStep[] {
  const { done, glance, upcoming } = input;
  const did = done
    .filter((entry) => entry.kind === "action" && !entry.undoneAt)
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(-shownDone)
    .map((entry): WorkStep => ({ id: entry.id, state: "did", text: entry.text }));
  const now: WorkStep[] =
    glance.tone === "busy" && glance.line
      ? [{ id: "now", state: "now", text: glance.line, progress: glance.progress }]
      : [];
  return [...did, ...now, ...nextSteps(upcoming)];
}

export function headGlance(glance: Glance): Glance {
  return glance.tone === "busy" ? { ...glance, line: null, progress: null } : glance;
}
