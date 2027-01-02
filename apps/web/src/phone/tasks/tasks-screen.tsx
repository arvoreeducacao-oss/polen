import { PlusIcon } from "@phosphor-icons/react";
import { AlarmIcon, ListChecksIcon, SearchIcon } from "../../components/icons.tsx";
import { useCallback, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import type { AgentTheme, PersonalAgentState } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { usePersonalAgent } from "../../screens/agents/personal/api.ts";
import { nextRunAt } from "../../screens/agents/personal/model.ts";
import { browserTimeZone, useTasks } from "../../screens/tasks/api.ts";
import {
  filterTasks,
  noTheme,
  taskList,
  taskViewOf,
  taskViews,
  type TaskList,
  type TaskView,
} from "../../screens/tasks/task-list-model.ts";
import { LookNow } from "../agent/look-now.tsx";
import { useWhen } from "../agent/subject-row.tsx";
import { useBackCloses } from "../back-guard.tsx";
import { FindField } from "../find-line.tsx";
import { PhoneRoom } from "../room.tsx";
import { useKeptScroll } from "../scroller.ts";
import { Segments } from "../segments.tsx";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { newTaskPath, taskViewPath } from "./paths.ts";
import { DoneRow, MovingRow, ScheduledRow, SuggestedRow, WaitingRow } from "./task-rows.tsx";
import "../agent/agent.css";
import "./tasks.css";

const previewed = 3;

function Group({
  title,
  count,
  more,
  children,
}: {
  title: string;
  count: number;
  more?: TaskView;
  children: ReactNode;
}) {
  const { t } = useI18n();
  if (count === 0) return null;
  return (
    <section aria-label={title}>
      <div className="ph-section">
        <h2>{title}</h2>
        <span className="ph-section-count num">{count}</span>
        {more ? (
          <Link
            className="ph-section-go"
            to={taskViewPath(more)}
            replace
            aria-label={t("phoneScreens.tasks.seeAllOf", { group: title })}
            onClick={() => feel("pick")}
          >
            {t("phoneScreens.tasks.seeAll")}
          </Link>
        ) : null}
      </div>
      <ul className="ph-task-list">{children}</ul>
    </section>
  );
}

export function AllTasks({ list, whole = false }: { list: TaskList; whole?: boolean }) {
  const { t } = useI18n();
  const shown = whole ? Number.POSITIVE_INFINITY : previewed;
  const { waiting, moving, suggested, scheduled, done } = list;
  return (
    <>
      <Group title={t("tasks.group.waiting")} count={waiting.length}>
        {waiting.map((item) => (
          <WaitingRow key={item.id} item={item} />
        ))}
      </Group>
      <Group title={t("tasks.group.moving")} count={moving.length}>
        {moving.map((item) => (
          <MovingRow key={item.subject.id} item={item} />
        ))}
      </Group>
      <Group
        title={t("tasks.group.suggested")}
        count={suggested.length}
        more={suggested.length > shown ? "suggested" : undefined}
      >
        {suggested.slice(0, shown).map((item) => (
          <SuggestedRow key={item.suggestion.id} item={item} />
        ))}
      </Group>
      <Group
        title={t("tasks.group.scheduled")}
        count={scheduled.length}
        more={scheduled.length > shown ? "scheduled" : undefined}
      >
        {scheduled.slice(0, shown).map((item) => (
          <ScheduledRow key={item.task.id} item={item} />
        ))}
      </Group>
      <Group title={t("tasks.group.done")} count={done.length}>
        {done.map((subject) => (
          <DoneRow key={subject.id} subject={subject} />
        ))}
      </Group>
    </>
  );
}

function countOf(list: TaskList): number {
  const { waiting, moving, suggested, scheduled, done } = list;
  return waiting.length + moving.length + suggested.length + scheduled.length + done.length;
}

function NewTaskLink() {
  const { t } = useI18n();
  return (
    <Link className="ph-bt go" to={newTaskPath} onClick={() => feel("tap")}>
      {t("tasks.new")}
    </Link>
  );
}

function NothingFromAgent({ agent, title }: { agent: PersonalAgentState; title: string }) {
  const { t } = useI18n();
  const when = useWhen(agent.timeZone);
  const next = nextRunAt(agent.upcoming);
  const looking = agent.now.some((item) => item.conversationId === agent.homeConversationId);
  return (
    <PhoneBlank
      icon={<ListChecksIcon size={30} weight="bold" />}
      title={title}
      text={next ? t("tasks.noneHelp", { time: when(next) }) : t("tasks.noneHelpPaused")}
    >
      <NewTaskLink />
      {looking ? <p role="status">{t("tasks.looking")}</p> : agent.status === "on" ? <LookNow /> : null}
    </PhoneBlank>
  );
}

function ListOf({ view, list, agent }: { view: TaskView; list: TaskList; agent: PersonalAgentState | null }) {
  const { t } = useI18n();
  if (agent && view === "suggested" && list.suggested.length === 0)
    return <NothingFromAgent agent={agent} title={t("tasks.noneSuggested")} />;
  if (agent && view === "all" && countOf(list) === 0) return <NothingFromAgent agent={agent} title={t("tasks.none")} />;
  if (view === "scheduled" && list.scheduled.length === 0)
    return (
      <PhoneBlank icon={<AlarmIcon size={30} weight="bold" />} title={t("tasks.empty")} text={t("tasks.emptyHelp")}>
        <NewTaskLink />
      </PhoneBlank>
    );
  if (view === "suggested")
    return (
      <ul className="ph-task-list ph-task-alone">
        {list.suggested.map((item) => (
          <SuggestedRow key={item.suggestion.id} item={item} />
        ))}
      </ul>
    );
  if (view === "scheduled")
    return (
      <>
        <ul className="ph-task-list ph-task-alone">
          {list.scheduled.map((item) => (
            <ScheduledRow key={item.task.id} item={item} />
          ))}
        </ul>
        <p className="ph-help">{t("tasks.timeZone", { zone: browserTimeZone() })}</p>
      </>
    );
  return <AllTasks list={list} />;
}

function ThemeChips({
  themes,
  value,
  onPick,
}: {
  themes: AgentTheme[];
  value: string | null;
  onPick: (theme: string | null) => void;
}) {
  const { t } = useI18n();
  const options = [
    { id: null, name: t("tasks.allThemes") },
    ...themes.map(({ id, name, emoji }) => ({ id, name: `${emoji} ${name}` })),
    { id: noTheme, name: t("tasks.noTheme") },
  ];
  return (
    <div className="ph-chips" role="radiogroup" aria-label={t("phoneScreens.tasks.themes")}>
      {options.map((option) => (
        <button
          key={option.id ?? "all"}
          type="button"
          role="radio"
          aria-checked={option.id === value}
          className="ph-chip"
          onClick={() => {
            feel("pick");
            onPick(option.id);
          }}
        >
          {option.name}
        </button>
      ))}
    </div>
  );
}

function FindTasks({
  list,
  agent,
  onClose,
}: {
  list: TaskList;
  agent: PersonalAgentState | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [theme, setTheme] = useState<string | null>(null);
  useBackCloses(true, onClose);
  const themes = agent?.themes ?? [];
  const found = filterTasks(list, { theme, text }, agent);
  return (
    <PhoneRoom
      top={
        <div className="ph-find-top ph-find-room" role="search">
          <FindField label={t("tasks.search")} query={text} onQuery={setText} onClose={onClose} />
          {themes.length > 0 ? <ThemeChips themes={themes} value={theme} onPick={setTheme} /> : null}
        </div>
      }
    >
      <h1 className="sr-only">{t("tasks.title")}</h1>
      {countOf(found) > 0 ? (
        <AllTasks list={found} whole />
      ) : (
        <PhoneBlank title={t("tasks.noMatch")}>
          <button
            type="button"
            className="ph-bt"
            onClick={() => {
              setText("");
              setTheme(null);
            }}
          >
            {t("tasks.clearFilters")}
          </button>
        </PhoneBlank>
      )}
    </PhoneRoom>
  );
}

export function PhoneTasksScreen() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tasks = useTasks();
  const agentQuery = usePersonalAgent();
  const agent = agentQuery.data && agentQuery.data.status !== "off" ? agentQuery.data : null;
  const view: TaskView = agent ? taskViewOf(params.get("view")) : "scheduled";
  const [finding, setFinding] = useState(false);
  const stopFinding = useCallback(() => setFinding(false), []);
  const loading = tasks.isLoading || agentQuery.isLoading;
  const ready = !loading && tasks.data !== undefined;
  useKeptScroll(`tasks:${view}`, ready && !finding);
  const list = taskList(agent, tasks.data ?? [], new Date());
  if (finding && ready) return <FindTasks key="find" list={list} agent={agent} onClose={stopFinding} />;
  const counts: Record<TaskView, number> = {
    all: 0,
    suggested: list.suggested.length,
    scheduled: list.scheduled.length,
  };
  return (
    <PhoneRoom
      refreshes
      key="list"
      actions={
        <div className="ph-room-duo ph-glass">
          <button
            type="button"
            aria-label={t("tasks.search")}
            disabled={!ready}
            onClick={() => {
              feel("tap");
              setFinding(true);
            }}
          >
            <SearchIcon size={22} weight="bold" aria-hidden="true" />
          </button>
          <Link to={newTaskPath} aria-label={t("tasks.new")} onClick={() => feel("tap")}>
            <PlusIcon size={22} weight="bold" aria-hidden="true" />
          </Link>
        </div>
      }
    >
      <h1 className="ph-room-name">{t("tasks.title")}</h1>
      {agent ? (
        <Segments
          label={t("tasks.view.label")}
          value={view}
          options={taskViews.map((value) => ({
            value,
            label: t(`tasks.view.${value}`),
            count: counts[value] > 0 ? counts[value] : undefined,
          }))}
          onPick={(next) => setParams(next === "all" ? {} : { view: next }, { replace: true })}
        />
      ) : null}
      {loading ? (
        <PhoneListSkeleton label={t("common.loading")} />
      ) : tasks.data === undefined ? (
        <PhoneListError
          error={tasks.error}
          title={t("phoneScreens.tasks.failed")}
          text={t("phoneScreens.tasks.failedHelp")}
          onRetry={() => tasks.refetch()}
        />
      ) : (
        <ListOf view={view} list={list} agent={agent} />
      )}
    </PhoneRoom>
  );
}
