import { CaretRightIcon, DotsThreeIcon, PlayIcon } from "@phosphor-icons/react";
import { AlarmIcon, PencilSimpleIcon, TrashIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useParams } from "react-router";
import type { Task, TaskRun } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { taskApi, taskKeys, useTaskChange, useTaskRuns, useTasks } from "../../screens/tasks/api.ts";
import { describeSchedule, formatRunTime } from "../../screens/tasks/schedule-text.ts";
import { DeleteChoice } from "../chats/chat-actions.tsx";
import { heldRowOf, ItemMenu, type HeldRow } from "../item-menu.tsx";
import { useLeave } from "../leave.ts";
import { PageFailure } from "../page-parts.tsx";
import { PhoneRoom } from "../room.tsx";
import { SwitchRow } from "../rows.tsx";
import { useKeptScroll } from "../scroller.ts";
import { Sheet } from "../sheet.tsx";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { editTaskPath, tasksPath } from "./paths.ts";
import { isOpenRun, runEnding, runLine, runMark } from "./run-words.ts";
import { Mark } from "./task-rows.tsx";
import "../agent/agent.css";
import "./tasks.css";

function RunRow({ run, timeZone }: { run: TaskRun; timeZone: string }) {
  const { t, locale } = useI18n();
  const face = (
    <>
      <Mark mark={runMark(run)} />
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{formatRunTime(run.startedAt, timeZone, locale)}</span>
        <span className="ph-item-line">{runLine(run, t)}</span>
        {run.status !== "error" && run.summary ? <span className="ph-item-line ph-two">{run.summary}</span> : null}
      </span>
    </>
  );
  return (
    <li className="ph-task-line">
      {run.conversationId ? (
        <Link className="ph-item" to={`/c/${run.conversationId}`} draggable={false} onClick={() => feel("tap")}>
          {face}
          <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
        </Link>
      ) : (
        <div className="ph-item">{face}</div>
      )}
    </li>
  );
}

function History({ task }: { task: Task }) {
  const { t } = useI18n();
  const runs = useTaskRuns(task.id, true);
  const id = "ph-task-history";
  return (
    <section aria-labelledby={id}>
      <div className="ph-section">
        <h2 id={id}>{t("tasks.history")}</h2>
      </div>
      {runs.isLoading ? (
        <PhoneListSkeleton label={t("common.loading")} count={3} />
      ) : runs.data === undefined ? (
        <PageFailure text={t("common.somethingWrong")} onRetry={() => void runs.refetch()} />
      ) : runs.data.length === 0 ? (
        <p className="ph-help">{t("tasks.historyEmpty")}</p>
      ) : (
        <ul className="ph-task-list">
          {runs.data.map((run) => (
            <RunRow key={run.id} run={run} timeZone={task.timeZone} />
          ))}
        </ul>
      )}
    </section>
  );
}

function useFeltEnding(last: TaskRun | null): void {
  const before = useRef(last);
  useEffect(() => {
    const ending = runEnding(before.current, last);
    before.current = last;
    if (ending) feel(ending);
  }, [last]);
}

function TaskOptions({ task }: { task: Task }) {
  const { t } = useI18n();
  const leave = useLeave(tasksPath);
  const [row, setRow] = useState<HeldRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const client = useQueryClient();
  const close = useCallback(() => setRow(null), []);
  const finish = useCallback(() => setDeleting(false), []);
  return (
    <>
      <button
        type="button"
        aria-label={t("phoneScreens.tasks.options")}
        aria-haspopup="menu"
        aria-expanded={row !== null}
        onClick={(event) => {
          feel("tap");
          setRow(heldRowOf(event.currentTarget));
        }}
      >
        <DotsThreeIcon size={24} weight="bold" aria-hidden="true" />
      </button>
      {row ? (
        <ItemMenu
          label={t("phoneScreens.tasks.options")}
          row={row}
          side="end"
          entries={[
            {
              id: "delete",
              icon: TrashIcon,
              label: t("tasks.delete"),
              danger: true,
              onSelect: () => setDeleting(true),
            },
          ]}
          onClose={close}
        />
      ) : null}
      {deleting ? (
        <Sheet title={t("tasks.deleteLabel", { title: task.title })} onClose={finish}>
          {(done) => (
            <>
              <p className="ph-page-note">{t("tasks.deleteConfirm", { title: task.title })}</p>
              <DeleteChoice
                onDone={done}
                onDelete={async () => {
                  await taskApi.remove(task.id);
                  flushSync(finish);
                  leave();
                  void client.invalidateQueries({ queryKey: taskKeys.all });
                }}
              />
            </>
          )}
        </Sheet>
      ) : null}
    </>
  );
}

function TaskRoom({ task }: { task: Task }) {
  const { t, locale } = useI18n();
  const toggle = useTaskChange((active: boolean) => taskApi.update(task.id, { status: active ? "active" : "paused" }));
  const runNow = useTaskChange(() => taskApi.runNow(task.id));
  const running = isOpenRun(task.lastRun);
  useFeltEnding(task.lastRun);
  useKeptScroll(`task:${task.id}`, true);
  const wrong = () => feel("wrong");
  return (
    <PhoneRoom
      parent={tasksPath}
      actions={
        <div className="ph-room-duo ph-glass">
          <Link
            to={editTaskPath(task.id)}
            aria-label={t("tasks.editLabel", { title: task.title })}
            onClick={() => feel("tap")}
          >
            <PencilSimpleIcon size={22} weight="bold" aria-hidden="true" />
          </Link>
          <TaskOptions task={task} />
        </div>
      }
    >
      <h1 className="ph-room-name">{task.title}</h1>
      <p className="ph-room-line">{describeSchedule(task.schedule, t, locale)}</p>
      <div className="ph-group">
        {task.status === "finished" ? (
          <div className="ph-item ph-item-slim">
            <span className="ph-grow ph-item-title">{t("phoneScreens.tasks.state")}</span>
            <span className="ph-item-value">{t("tasks.status.finished" as MessageKey)}</span>
          </div>
        ) : (
          <SwitchRow
            label={t("phoneScreens.tasks.on")}
            on={toggle.isPending ? toggle.variables : task.status === "active"}
            disabled={toggle.isPending}
            onChange={() => toggle.mutate(task.status !== "active", { onError: wrong })}
          />
        )}
        {task.nextRunAt ? (
          <div className="ph-item ph-item-slim">
            <span className="ph-grow ph-item-title">{t("phoneScreens.tasks.next")}</span>
            <span className="ph-item-value ph-task-when">{formatRunTime(task.nextRunAt, task.timeZone, locale)}</span>
          </div>
        ) : null}
        <div className="ph-item ph-item-slim">
          <span className="ph-grow ph-item-title">{t("tasks.editor.delivery")}</span>
          <span className="ph-item-value ph-cut">{t(`phoneScreens.tasks.delivery.${task.delivery}`)}</span>
        </div>
      </div>
      {toggle.isError || runNow.isError ? (
        <p className="ph-error" role="alert">
          {t("tasks.actionFailed")}
        </p>
      ) : null}
      <button
        type="button"
        className="ph-bt ph-task-run"
        disabled={runNow.isPending || running}
        onClick={() => {
          feel("tap");
          runNow.mutate(undefined, { onError: wrong });
        }}
      >
        <PlayIcon size={18} weight="fill" aria-hidden="true" />
        {t(running ? (`tasks.run.status.${task.lastRun?.status}` as MessageKey) : "tasks.runNow")}
      </button>
      <History task={task} />
    </PhoneRoom>
  );
}

export function TaskMissing() {
  const { t } = useI18n();
  return (
    <PhoneRoom parent={tasksPath}>
      <PhoneBlank icon={<AlarmIcon size={30} weight="bold" />} title={t("phoneScreens.tasks.gone")}>
        <Link className="ph-bt" to={tasksPath} replace onClick={() => feel("tap")}>
          {t("phoneScreens.tasks.seeTasks")}
        </Link>
      </PhoneBlank>
    </PhoneRoom>
  );
}

export function useTaskHere() {
  const { taskId } = useParams();
  const tasks = useTasks();
  return { tasks, task: tasks.data?.find((task) => task.id === taskId) };
}

export function TaskNotReady({ tasks }: { tasks: ReturnType<typeof useTasks> }) {
  const { t } = useI18n();
  if (tasks.data) return <TaskMissing />;
  return (
    <PhoneRoom parent={tasksPath}>
      {tasks.isLoading ? (
        <PhoneListSkeleton label={t("common.loading")} />
      ) : (
        <PhoneListError
          error={tasks.error}
          title={t("phoneScreens.tasks.failed")}
          text={t("phoneScreens.tasks.failedHelp")}
          onRetry={() => tasks.refetch()}
        />
      )}
    </PhoneRoom>
  );
}

export function PhoneTaskScreen() {
  const { task, tasks } = useTaskHere();
  return task ? <TaskRoom key={task.id} task={task} /> : <TaskNotReady tasks={tasks} />;
}
