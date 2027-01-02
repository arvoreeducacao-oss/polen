import { CaretRightIcon, CheckIcon, CircleNotchIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, HandIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useId, useState } from "react";
import type { Message } from "@polen/shared";
import { Collapse } from "../../components/motion.tsx";
import { useStepLine, useWork, WorkTimeline, type StepLine } from "../../components/work-steps.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import type { StepItem, TimelineItem } from "../../lib/work-timeline.ts";
import { feel } from "../touch.ts";

const stepsShown = 4;

export function liveSteps(items: readonly TimelineItem[]): { earlier: number; shown: StepItem[] } {
  const steps = items.filter((item): item is StepItem => item.type !== "thought");
  const shown = steps.slice(-stepsShown);
  return { earlier: steps.length - shown.length, shown };
}

function StepMark({ state }: { state: StepLine["state"] }) {
  const props = { size: 18, weight: "bold", "aria-hidden": true } as const;
  if (state === "running") return <CircleNotchIcon {...props} className="ph-step-ring" />;
  if (state === "waiting") return <HandIcon {...props} />;
  if (state === "failed") return <WarningCircleIcon {...props} />;
  return <CheckIcon {...props} />;
}

function StepRow({ line }: { line: StepLine }) {
  return (
    <span className="ph-step" data-state={line.state}>
      <StepMark state={line.state} />
      <span className="ph-cut">
        {line.verb}
        {line.detail ? <span className="ph-step-detail"> {line.detail}</span> : null}
      </span>
    </span>
  );
}

export function PhoneSteps({ message }: { message: Message }) {
  const { t, plural } = useI18n();
  const { items, retried, live, failed, worked, summary } = useWork(message);
  const lineOf = useStepLine();
  const [open, setOpen] = useState(false);
  const timelineId = useId();
  if (items.length === 0) return null;
  const toggle = () => {
    feel("tap");
    setOpen((value) => !value);
  };
  const { earlier, shown } = liveSteps(items);
  const writing = message.parts.at(-1)?.type === "text";
  const lines = shown.map((item) => ({ key: item.key, line: lineOf(item) }));
  const thinking = live && !writing && !lines.some(({ line }) => line.state === "running" || line.state === "waiting");
  const said = live ? "" : summary();

  return (
    <div className="ph-work" data-live={live || undefined}>
      <button
        type="button"
        className={live ? "ph-work-live" : "ph-work-done"}
        aria-expanded={open}
        aria-controls={timelineId}
        onClick={toggle}
      >
        {live ? (
          <>
            {earlier > 0 ? (
              <span className="ph-step ph-step-earlier">{plural("phoneScreens.chat.earlierSteps", earlier)}</span>
            ) : null}
            {lines.map(({ key, line }) => (
              <StepRow key={key} line={line} />
            ))}
            {thinking ? <StepRow line={{ verb: t("chat.thinking"), detail: "", state: "running" }} /> : null}
          </>
        ) : (
          <>
            <CheckCircleIcon size={18} weight="fill" aria-hidden="true" />
            <span className="ph-cut">
              {worked}
              {said ? ` · ${said}` : null}
              {failed > 0 ? <span className="ph-work-failed"> · {plural("chat.stepsFailed", failed)}</span> : null}
            </span>
            <CaretRightIcon size={14} weight="bold" className="ph-work-caret" aria-hidden="true" />
          </>
        )}
      </button>
      <Collapse open={open} id={timelineId}>
        <WorkTimeline items={items} retried={retried} />
      </Collapse>
    </div>
  );
}
