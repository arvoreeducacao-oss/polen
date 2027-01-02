import { CaretDownIcon, CaretRightIcon, CheckIcon, CircleNotchIcon, XIcon } from "@phosphor-icons/react";
import { StackIcon } from "../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { agentSubjectLink, type AgentSubject, type AgentTheme } from "@polen/shared";
import { agentErrorCode, personalAgentApi, useAgentMutation } from "../agents/personal/api.ts";
import { subjectStatus, upcomingLabel } from "../agents/personal/model.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { describeSchedule, formatRunTime } from "./schedule-text.ts";
import type { MovingItem, ScheduledItem, SuggestedItem, WaitingItem } from "./task-list-model.ts";

export function ThemeMark({ theme }: { theme: AgentTheme | null }) {
  return (
    <span className="tl-mark" aria-hidden="true">
      {theme ? theme.emoji : <StackIcon size={16} weight="bold" />}
    </span>
  );
}

export function ThemeName({ theme, shown }: { theme: AgentTheme | null; shown: boolean }) {
  const { t } = useI18n();
  return shown ? <span className="tl-theme">{theme?.name ?? t("tasks.noTheme")}</span> : null;
}

export function TaskSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="tl-section" aria-label={title}>
      {title ? <h2 className="tl-heading">{title}</h2> : null}
      <ul className="tl-list">{children}</ul>
    </section>
  );
}

function LinkedRow({
  theme,
  themed,
  title,
  line,
  tone = "",
  to,
  end,
}: {
  theme: AgentTheme | null;
  themed: boolean;
  title: string;
  line: string;
  tone?: string;
  to: string;
  end?: ReactNode;
}) {
  return (
    <li className="tl-row tl-linked">
      <ThemeMark theme={theme} />
      <div className="tl-main">
        <Link className="tl-title" to={to}>
          {title}
        </Link>
        <span className={`tl-line ${tone}`}>{line}</span>
      </div>
      <ThemeName theme={theme} shown={themed} />
      <span className="tl-end" aria-hidden="true">
        {end}
      </span>
    </li>
  );
}

export function WaitingRow({ item, themed }: { item: WaitingItem; themed: boolean }) {
  const { t } = useI18n();
  return (
    <LinkedRow
      theme={item.theme}
      themed={themed}
      title={item.title}
      line={item.line ?? t("tasks.run.status.waiting_approval")}
      tone="need"
      to={item.to}
      end={<span className="tl-open">{t("tasks.open")}</span>}
    />
  );
}

export function MovingRow({ item, themed }: { item: MovingItem; themed: boolean }) {
  const { t } = useI18n();
  const status = subjectStatus(item.subject, item.running);
  return (
    <LinkedRow
      theme={item.theme}
      themed={themed}
      title={item.subject.title}
      line={item.subject.statusLine || t(status.label)}
      tone={item.running ? "busy" : ""}
      to={agentSubjectLink(item.subject.id)}
    />
  );
}

export function ScheduledSummaryRow({ item, themed, to }: { item: ScheduledItem; themed: boolean; to: string }) {
  const { t, locale } = useI18n();
  const { task } = item;
  const next = task.nextRunAt;
  return (
    <LinkedRow
      theme={item.theme}
      themed={themed}
      title={task.title}
      line={describeSchedule(task.schedule, t, locale)}
      to={to}
      end={
        next
          ? upcomingLabel(
              { at: next },
              {
                locale,
                timeZone: task.timeZone,
                now: new Date(),
                dayLabel: () => formatRunTime(next, task.timeZone, locale),
              },
            )
          : t(task.status === "paused" ? "tasks.status.paused" : "tasks.status.finished")
      }
    />
  );
}

export function SuggestionRow({
  item,
  themed,
  dismissed,
  onDismiss,
  onRestore,
}: {
  item: SuggestedItem;
  themed: boolean;
  dismissed: boolean;
  onDismiss: () => void;
  onRestore: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { suggestion } = item;
  const start = useAgentMutation(() => personalAgentApi.startSuggestion(suggestion.id));
  const dismiss = useAgentMutation(() => personalAgentApi.dismissSuggestion(suggestion.id));
  const restore = useAgentMutation(() => personalAgentApi.restoreSuggestion(suggestion.id));
  const error = start.error ?? dismiss.error ?? restore.error;
  const busy = start.isPending || dismiss.isPending || restore.isPending;
  if (dismissed)
    return (
      <li className="tl-row tl-dismissed" role="status">
        <ThemeMark theme={item.theme} />
        <div className="tl-main">
          <span className="tl-line">{t("tasks.suggestion.dismissed", { title: suggestion.title })}</span>
          {error ? (
            <span className="help err" role="alert">
              {t(`tasks.agentError.${agentErrorCode(error)}`)}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          className="btn sm g"
          disabled={busy}
          onClick={() => void restore.mutateAsync(undefined).then(onRestore, () => undefined)}
        >
          {t("personalAgent.undo")}
        </button>
      </li>
    );
  return (
    <li className="tl-row tl-suggestion" data-el="task-suggestion">
      <ThemeMark theme={item.theme} />
      <div className="tl-main">
        <span className="tl-title">{suggestion.title}</span>
        <span className="tl-line">{suggestion.reason}</span>
        {error ? (
          <span className="help err" role="alert">
            {t(`tasks.agentError.${agentErrorCode(error)}`)}
          </span>
        ) : null}
      </div>
      <ThemeName theme={item.theme} shown={themed} />
      <div className="tl-actions">
        <button
          type="button"
          className="btn sm"
          aria-label={t("tasks.suggestion.startNamed", { title: suggestion.title })}
          disabled={busy}
          onClick={() =>
            start.mutate(undefined, { onSuccess: (subject) => void navigate(agentSubjectLink(subject.id)) })
          }
        >
          {start.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("tasks.suggestion.start")}
        </button>
        <button
          type="button"
          className="tl-dismiss"
          aria-label={t("tasks.suggestion.dismissNamed", { title: suggestion.title })}
          title={t("tasks.suggestion.dismiss")}
          disabled={busy}
          onClick={() => void dismiss.mutateAsync(undefined).then(onDismiss, () => undefined)}
        >
          <XIcon size={16} weight="bold" />
        </button>
      </div>
    </li>
  );
}

export function DoneToday({ subjects }: { subjects: AgentSubject[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (subjects.length === 0) return null;
  return (
    <section className="tl-section tl-done">
      <button type="button" className="tl-done-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <CaretDownIcon size={16} weight="bold" /> : <CaretRightIcon size={16} weight="bold" />}
        {t("tasks.group.done")}
        <span className="tl-count">{subjects.length}</span>
      </button>
      {open ? (
        <ul className="tl-list">
          {subjects.map((subject) => (
            <li key={subject.id} className="tl-row tl-linked">
              <span className="tl-mark" aria-hidden="true">
                <CheckIcon size={16} weight="bold" />
              </span>
              <div className="tl-main">
                <Link className="tl-title" to={agentSubjectLink(subject.id)}>
                  {subject.title}
                </Link>
                {subject.statusLine ? <span className="tl-line">{subject.statusLine}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
