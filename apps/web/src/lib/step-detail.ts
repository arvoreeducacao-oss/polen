import { bridgeToolName } from "@polen/shared";
const commandStart =
  /^(?:\$\s|npm |pnpm |yarn |npx |git |grep |rg |ls |cat |cd |python|node |curl |make |docker |kubectl )/;

export function detailLooksLikeCode(detail: string): boolean {
  const text = detail.trim();
  if (!text) return false;
  if (/^https?:\/\//i.test(text)) return true;
  if (commandStart.test(text)) return true;
  if (/^(?:select\s.+\sfrom\s|with\s+\w+\s+as\s*\(|insert\s+into\s|delete\s+from\s|update\s+\w+\s+set\s)/i.test(text))
    return true;
  if (!/\s/.test(text)) return /[/\\.:_=-]/.test(text);
  return /^[~.]?\/\S/.test(text) || /\.[a-z0-9]{1,6}$/i.test(text.split(/\s+/).at(-1) ?? "");
}

export type StepSummary = { tools: number; failed: number; thought: boolean };

type StepLike = { id: string; name: string; status: string };

function toolName(step: StepLike): string {
  return bridgeToolName(step.name);
}

export function retriedStepIds(steps: readonly StepLike[]): Set<string> {
  const retried = new Set<string>();
  steps.forEach((step, index) => {
    if (step.status !== "error") return;
    const retriedLater = steps
      .slice(index + 1)
      .some((later) => toolName(later) === toolName(step) && (later.status === "done" || later.status === "running"));
    if (retriedLater) retried.add(step.id);
  });
  return retried;
}

export function summarizeSteps(
  tools: readonly { id?: string; status: string }[],
  thought: boolean,
  retried: ReadonlySet<string> = new Set(),
): StepSummary {
  return {
    tools: tools.length,
    failed: tools.filter(
      (tool) => (tool.status === "error" || tool.status === "denied") && !(tool.id && retried.has(tool.id)),
    ).length,
    thought,
  };
}
