import { CaretRightIcon, CircleNotchIcon, XIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, MinusCircleIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { Link, useNavigate } from "react-router";
import { agentSubjectLink, type AgentSubject, type AgentTheme } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { agentErrorCode, personalAgentApi, useAgentMutation } from "../../screens/agents/personal/api.ts";
import { subjectStatus } from "../../screens/agents/personal/model.ts";
import { taskApi, useTaskChange } from "../../screens/tasks/api.ts";
import { describeSchedule } from "../../screens/tasks/schedule-text.ts";
import type { MovingItem, ScheduledItem, SuggestedItem, WaitingItem } from "../../screens/tasks/task-list-model.ts";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { taskPath } from "./paths.ts";
import { lastRunTrouble, type RunMark } from "./run-words.ts";

export function Mark({ mark }: { mark: RunMark }) {
  return (
    <span className="ph-task-mark" data-mark={mark} aria-hidden="true">
      {mark === "busy" ? (
        <CircleNotchIcon size={18} weight="bold" className="spin" />
      ) : mark === "need" ? (
        <span className="ph-dot need" />
      ) : mark === "done" ? (
        <CheckCircleIcon size={22} weight="fill" />
      ) : mark === "failed" ? (
        <WarningCircleIcon size={22} weight="fill" />
      ) : (
        <MinusCircleIcon size={22} weight="bold" />
      )}
    </span>
  );
}

function withTheme(line: string | null, theme: AgentTheme | null): string {
  return [line, theme?.name].filter(Boolean).join(" · ");
}

export function TaskRow({ mark, title, line, to }: { mark: RunMark; title: string; line: string; to: string }) {
  return (
    <li className="ph-task-line">
      <Link className="ph-item" to={to} draggable={false} onClick={() => feel("tap")}>
        <Mark mark={mark} />
        <span className="ph-grow">
          <span className="ph-item-title ph-cut">{title}</span>
          {line ? <span className="ph-item-line ph-two">{line}</span> : null}
        </span>
        <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
      </Link>
    </li>
  );
}

export function WaitingRow({ item }: { item: WaitingItem }) {
  const { t } = useI18n();
  return (
    <TaskRow
      mark="need"
      title={item.title}
      line={withTheme(item.line ?? t("tasks.run.status.waiting_approval"), item.theme)}
      to={item.to}
    />
  );
}

export function MovingRow({ item }: { item: MovingItem }) {
  const { t } = useI18n();
  const { subject, running, theme } = item;
  return (
    <TaskRow
      mark={running ? "busy" : "quiet"}
      title={subject.title}
      line={withTheme(subject.statusLine || t(subjectStatus(subject, running).label), theme)}
      to={agentSubjectLink(subject.id)}
    />
  );
}

export function DoneRow({ subject }: { subject: AgentSubject }) {
  return (
    <TaskRow mark="done" title={subject.title} line={subject.statusLine ?? ""} to={agentSubjectLink(subject.id)} />
  );
}

export function SuggestedRow({ item }: { item: SuggestedItem }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { suggestion, theme } = item;
  const start = useAgentMutation(() => personalAgentApi.startSuggestion(suggestion.id));
  const dismiss = useAgentMutation(() => personalAgentApi.dismissSuggestion(suggestion.id));
  const restore = useAgentMutation(() => personalAgentApi.restoreSuggestion(suggestion.id));
  const error = start.error ?? dismiss.error;
  const busy = start.isPending || dismiss.isPending;
  const undo = () =>
    restore.mutate(undefined, {
      onError: (failure) => {
        feel("wrong");
        showToast({ text: t(`tasks.agentError.${agentErrorCode(failure)}`) });
      },
    });
  return (
    <li className="ph-task-line" data-el="task-suggestion">
      <div className="ph-item">
        <span className="ph-grow">
          <span className="ph-item-title ph-two">{suggestion.title}</span>
          <span className="ph-item-line ph-two">{withTheme(suggestion.reason, theme)}</span>
          {error ? (
            <span className="ph-item-line ph-failed" role="alert">
              {t(`tasks.agentError.${agentErrorCode(error)}`)}
            </span>
          ) : null}
        </span>
        <button
          type="button"
          className="ph-bt ph-task-start"
          aria-label={t("tasks.suggestion.startNamed", { title: suggestion.title })}
          disabled={busy}
          onClick={() => {
            feel("tap");
            start.mutate(undefined, {
              onSuccess: (subject) => void navigate(agentSubjectLink(subject.id)),
              onError: () => feel("wrong"),
            });
          }}
        >
          {t("tasks.suggestion.start")}
        </button>
        <button
          type="button"
          className="ph-hit ph-task-dismiss"
          aria-label={t("tasks.suggestion.dismissNamed", { title: suggestion.title })}
          disabled={busy}
          onClick={() => {
            feel("pick");
            dismiss.mutate(undefined, {
              onSuccess: () =>
                showToast({
                  text: t("tasks.suggestion.dismissed", { title: suggestion.title }),
                  action: { label: t("personalAgent.undo"), run: undo },
                }),
              onError: () => feel("wrong"),
            });
          }}
        >
          <XIcon size={18} weight="bold" aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

export function ScheduledRow({ item }: { item: ScheduledItem }) {
  const { t, locale } = useI18n();
  const { task, theme } = item;
  const toggle = useTaskChange((active: boolean) => taskApi.update(task.id, { status: active ? "active" : "paused" }));
  const on = toggle.isPending ? toggle.variables : task.status === "active";
  const trouble = lastRunTrouble(task, t);
  return (
    <li className="ph-task-line" data-el="scheduled-task">
      <div className="ph-item">
        <Link className="ph-row-open" to={taskPath(task.id)} draggable={false} onClick={() => feel("tap")}>
          <span className="ph-item-title ph-cut">{task.title}</span>
          <span className="ph-item-line ph-two">{withTheme(describeSchedule(task.schedule, t, locale), theme)}</span>
          {trouble ? (
            <span className={task.lastRun?.status === "error" ? "ph-item-line ph-failed" : "ph-item-line ph-task-need"}>
              {trouble}
            </span>
          ) : null}
          {toggle.isError ? (
            <span className="ph-item-line ph-failed" role="alert">
              {t("tasks.actionFailed")}
            </span>
          ) : null}
        </Link>
        {task.status === "finished" ? (
          <span className="ph-item-value">{t(`tasks.status.${task.status}` as MessageKey)}</span>
        ) : (
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={t("tasks.toggle", { title: task.title })}
            className="ph-row-switch"
            disabled={toggle.isPending}
            onClick={() => {
              feel("pick");
              toggle.mutate(task.status !== "active", { onError: () => feel("wrong") });
            }}
          >
            <span className="ph-switch" data-on={on} aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  );
}
