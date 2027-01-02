import { CaretDownIcon, CaretRightIcon, CircleNotchIcon, PlayIcon } from "@phosphor-icons/react";
import { HandIcon, PencilSimpleIcon, TrashIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { Link } from "react-router";
import type { Task, TaskRun } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { taskApi, useTaskChange, useTaskRuns } from "./api.ts";
import { describeSchedule, formatRunTime, runProblem } from "./schedule-text.ts";
import type { ScheduledItem } from "./task-list-model.ts";
import { ThemeMark, ThemeName } from "./task-rows.tsx";

function runTone(run: TaskRun): string {
  if (run.status === "error") return " err";
  if (run.status === "waiting_approval") return " warn";
  if (run.status === "done") return " ok";
  return "";
}

function RunLine({ run, timeZone }: { run: TaskRun; timeZone: string }) {
  const { t, locale } = useI18n();
  const problem = runProblem(run, t);
  return (
    <li className="tasks-run">
      <div className="tasks-run-head">
        <span className={`tag tasks-status${runTone(run)}`}>{t(`tasks.run.status.${run.status}` as MessageKey)}</span>
        <span className="tasks-run-time">{formatRunTime(run.startedAt, timeZone, locale)}</span>
        <span className="tag" title={run.trigger === "catch_up" ? t("tasks.run.catchUpHelp") : undefined}>
          {t(`tasks.run.trigger.${run.trigger}` as MessageKey)}
        </span>
        <span className="sp" />
        {run.conversationId ? (
          <Link className="tasks-link" to={`/c/${run.conversationId}`}>
            {t("tasks.openChat")}
          </Link>
        ) : null}
      </div>
      {problem ? <div className="dd tasks-problem">{problem}</div> : null}
      {!problem && run.summary ? <div className="dd tasks-summary">{run.summary}</div> : null}
    </li>
  );
}

function RunHistory({ task }: { task: Task }) {
  const { t } = useI18n();
  const runs = useTaskRuns(task.id, true);
  let body;
  if (runs.isLoading)
    body = (
      <div className="dd tasks-history-state" role="status">
        <CircleNotchIcon size={14} className="spin" /> {t("common.loading")}
      </div>
    );
  else if (runs.error)
    body = (
      <div className="dd tasks-history-state" role="alert">
        <WarningCircleIcon size={14} /> {t("common.somethingWrong")}{" "}
        <button className="btn sm" onClick={() => void runs.refetch()}>
          {t("common.retry")}
        </button>
      </div>
    );
  else if (!runs.data?.length) body = <div className="dd tasks-history-state">{t("tasks.historyEmpty")}</div>;
  else
    body = (
      <ul className="tasks-runs">
        {runs.data.map((run) => (
          <RunLine key={run.id} run={run} timeZone={task.timeZone} />
        ))}
      </ul>
    );
  return (
    <section className="tasks-history" aria-label={t("tasks.historyLabel", { title: task.title })}>
      {body}
    </section>
  );
}

export function ScheduledTask({ item, themed, onEdit }: { item: ScheduledItem; themed: boolean; onEdit: () => void }) {
  const { task, theme } = item;
  const { t, locale } = useI18n();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const toggle = useTaskChange((active: boolean) => taskApi.update(task.id, { status: active ? "active" : "paused" }));
  const runNow = useTaskChange(() => taskApi.runNow(task.id));
  const remove = useTaskChange(() => taskApi.remove(task.id));
  const failed = toggle.isError || runNow.isError || remove.isError;
  const last = task.lastRun;
  const running = last?.status === "running" || last?.status === "waiting_approval";
  const problem = last ? runProblem(last, t) : null;

  return (
    <li className="tl-row tl-scheduled" data-el="scheduled-task">
      <ThemeMark theme={theme} />
      <div className="tl-main">
        <div className="row tasks-title-row">
          <span className="tl-title">{task.title}</span>
          {task.status !== "active" ? (
            <span className="tag">{t(`tasks.status.${task.status}` as MessageKey)}</span>
          ) : null}
          {last?.status === "waiting_approval" ? (
            <Link to={`/c/${last.conversationId}`} className="tag tasks-status warn">
              <HandIcon size={11} />
              {t("tasks.run.status.waiting_approval")}
            </Link>
          ) : null}
        </div>
        <div className="tl-line">
          {describeSchedule(task.schedule, t, locale)}
          {task.nextRunAt
            ? ` · ${t("tasks.next", { time: formatRunTime(task.nextRunAt, task.timeZone, locale) })}`
            : ""}
        </div>
        {last ? (
          <div className="tl-line tasks-last">
            <span className={`tasks-dot${runTone(last)}`} aria-hidden="true" />
            {t("tasks.lastRun", { time: formatRunTime(last.startedAt, task.timeZone, locale) })}
            {last.status === "waiting_approval" ? "" : ` · ${t(`tasks.run.status.${last.status}` as MessageKey)}`}
            {problem ? ` · ${problem}` : last.summary && !running ? ` · ${last.summary}` : ""}
          </div>
        ) : null}
        {failed ? (
          <p className="help err" role="alert">
            {t("tasks.actionFailed")}
          </p>
        ) : null}
        <button
          type="button"
          className="tasks-history-toggle"
          aria-expanded={historyOpen}
          onClick={() => setHistoryOpen((open) => !open)}
        >
          {historyOpen ? <CaretDownIcon size={13} weight="bold" /> : <CaretRightIcon size={13} weight="bold" />}
          {t("tasks.history")}
        </button>
      </div>
      <ThemeName theme={theme} shown={themed && !confirmDelete} />
      {confirmDelete ? (
        <div
          className="tasks-actions tasks-confirm"
          role="group"
          aria-label={t("tasks.deleteLabel", { title: task.title })}
        >
          <span className="tasks-confirm-text">{t("tasks.deleteConfirm", { title: task.title })}</span>
          <button className="btn sm" onClick={() => setConfirmDelete(false)}>
            {t("common.cancel")}
          </button>
          <button className="btn sm danger" disabled={remove.isPending} onClick={() => remove.mutate(undefined)}>
            {remove.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("tasks.delete")}
          </button>
        </div>
      ) : (
        <div className="tasks-actions">
          <button
            className="tog"
            role="switch"
            aria-checked={task.status === "active"}
            aria-label={t("tasks.toggle", { title: task.title })}
            disabled={toggle.isPending || task.status === "finished"}
            onClick={() => toggle.mutate(task.status !== "active")}
          />
          <button
            className="ib"
            aria-label={t("tasks.runNowLabel", { title: task.title })}
            title={t("tasks.runNow")}
            disabled={runNow.isPending || running}
            onClick={() => runNow.mutate(undefined)}
          >
            {runNow.isPending || running ? <CircleNotchIcon size={15} className="spin" /> : <PlayIcon size={15} />}
          </button>
          <button
            className="ib"
            aria-label={t("tasks.editLabel", { title: task.title })}
            title={t("common.edit")}
            onClick={onEdit}
          >
            <PencilSimpleIcon size={15} />
          </button>
          <button
            className="ib"
            aria-label={t("tasks.deleteLabel", { title: task.title })}
            title={t("tasks.delete")}
            onClick={() => setConfirmDelete(true)}
          >
            <TrashIcon size={15} />
          </button>
        </div>
      )}
      {historyOpen ? <RunHistory task={task} /> : null}
    </li>
  );
}
