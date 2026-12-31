import { CheckIcon } from "@phosphor-icons/react";
import type { AgentUpcoming } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useWhen } from "./subject-row.tsx";
import type { WorkStep } from "./subject-work.ts";

function useStepName(): (item: AgentUpcoming) => string {
  const { t } = useI18n();
  return (item) =>
    item.kind === "brief"
      ? t("personalAgent.next.brief")
      : item.kind === "check"
        ? t("personalAgent.next.check")
        : item.title;
}

const stateNames = {
  did: "personalAgent.state.done",
  now: "personalAgent.state.working",
  next: "personalAgent.next.title",
} as const;

export function WorkSteps({ steps, timeZone }: { steps: WorkStep[]; timeZone: string }) {
  const { t } = useI18n();
  const nameOf = useStepName();
  const when = useWhen(timeZone);
  if (steps.length === 0) return null;
  return (
    <ul className="ph-steps" data-el="subject-steps">
      {steps.map((step) => (
        <li key={step.id} data-state={step.state}>
          <span className="ph-steps-mark" aria-hidden="true">
            {step.state === "did" ? (
              <CheckIcon size={18} weight="bold" />
            ) : (
              <span className={step.state === "now" ? "ph-spin" : "ph-steps-dot"} />
            )}
          </span>
          <span className="sr-only">{t(stateNames[step.state])}: </span>
          {step.state === "next" ? (
            <>
              <span className="ph-grow">{nameOf(step.item)}</span>
              <span className="ph-chat-when num">{when(step.item)}</span>
            </>
          ) : (
            <span className="ph-grow">
              {step.state === "now" && step.progress
                ? `${step.text}, ${t("personalAgent.now.progress", step.progress)}`
                : step.text}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
