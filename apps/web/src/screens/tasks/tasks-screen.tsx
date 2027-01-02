import {
  AlarmIcon,
  CaretDownIcon,
  CheckIcon,
  CircleNotchIcon,
  PaperPlaneTiltIcon,
  PlusIcon,
  StackIcon,
  XIcon,
} from "@phosphor-icons/react";
import { SearchIcon, TasksIcon } from "../../components/icons.tsx";
import { useMemo, useState, type ComponentType, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  agentSubjectLink,
  maxTaskRequestChars,
  type AgentTheme,
  type PersonalAgentState,
  type Task,
} from "@polen/shared";
import { MenuRow, PointerMenu, type MenuPoint } from "../../components/pointer-menu.tsx";
import { EmptyState, ErrorState, LoadingNote, SkeletonText } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { agentErrorCode, personalAgentApi, useAgentMutation, usePersonalAgent } from "../agents/personal/api.ts";
import { nextRunAt, upcomingLabel } from "../agents/personal/model.ts";
import { browserTimeZone, useTasks } from "./api.ts";
import { ScheduledTask } from "./scheduled-task.tsx";
import { TaskEditor } from "./task-editor.tsx";
import {
  filterTasks,
  noTheme,
  requestTitle,
  taskList,
  taskViewOf,
  taskViews,
  withDismissed,
  type DismissedSuggestion,
  type TaskList,
  type TaskView,
} from "./task-list-model.ts";
import { DoneToday, MovingRow, ScheduledSummaryRow, SuggestionRow, TaskSection, WaitingRow } from "./task-rows.tsx";

const viewLink = (view: TaskView) => (view === "all" ? "/tasks" : `/tasks?view=${view}`);

function TasksSkeleton() {
  return (
    <div className="tl-section" aria-hidden="true">
      <ul className="tl-list">
        {[180, 230, 150].map((width) => (
          <li key={width} className="tl-row">
            <span className="tl-mark skeleton-fill tl-mark-skeleton" />
            <div className="tl-main">
              <span className="tl-title">
                <SkeletonText width={width} />
              </span>
              <span className="tl-line">
                <SkeletonText width={width + 90} />
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AskTask({
  agent,
  themeId,
  onForm,
}: {
  agent: PersonalAgentState;
  themeId: string | null;
  onForm: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const create = useAgentMutation(personalAgentApi.createSubject);
  const known = agent.themes.some((theme) => theme.id === themeId) ? themeId : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const request = text.trim();
    if (!request || create.isPending) return;
    create.mutate(
      { title: requestTitle(request), request, themeId: known },
      { onSuccess: (subject) => void navigate(agentSubjectLink(subject.id)) },
    );
  };
  return (
    <form className="tl-ask-form" onSubmit={submit}>
      <div className="tl-ask">
        <button type="button" className="ib" aria-label={t("tasks.new")} title={t("tasks.new")} onClick={onForm}>
          <PlusIcon size={16} weight="bold" />
        </button>
        <input
          value={text}
          maxLength={maxTaskRequestChars}
          placeholder={t("tasks.ask")}
          aria-label={t("tasks.ask")}
          onChange={(event) => setText(event.target.value)}
        />
        {text.trim() ? (
          <button type="submit" className="btn p sm" disabled={create.isPending}>
            {create.isPending ? (
              <CircleNotchIcon size={14} className="spin" />
            ) : (
              <PaperPlaneTiltIcon size={14} weight="bold" />
            )}
            {t("tasks.askSend")}
          </button>
        ) : null}
      </div>
      {create.isError ? (
        <p className="help err" role="alert">
          {t(`tasks.agentError.${agentErrorCode(create.error)}`)}
        </p>
      ) : null}
    </form>
  );
}

function emojiIcon(emoji: string): ComponentType<{ size?: number; className?: string }> {
  return function ThemeEmoji({ className = "" }) {
    return (
      <span className={`tl-menu-emoji ${className}`} aria-hidden="true">
        {emoji}
      </span>
    );
  };
}

function ThemeFilter({
  themes,
  value,
  onPick,
}: {
  themes: AgentTheme[];
  value: string | null;
  onPick: (theme: string | null) => void;
}) {
  const { t } = useI18n();
  const [point, setPoint] = useState<MenuPoint | null>(null);
  const current = themes.find((theme) => theme.id === value);
  const options = useMemo(
    () => [
      { id: null, name: t("tasks.allThemes"), Icon: StackIcon },
      ...themes.map((theme) => ({ id: theme.id, name: theme.name, Icon: emojiIcon(theme.emoji) })),
      { id: noTheme, name: t("tasks.noTheme"), Icon: StackIcon },
    ],
    [themes, t],
  );
  return (
    <>
      <button
        type="button"
        className="btn tl-theme-filter"
        aria-haspopup="menu"
        aria-expanded={point !== null}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setPoint(point ? null : { x: rect.left, y: rect.bottom + 2 });
        }}
      >
        {current ? (
          <span className="tl-menu-emoji" aria-hidden="true">
            {current.emoji}
          </span>
        ) : null}
        {current?.name ?? t(value === noTheme ? "tasks.noTheme" : "tasks.allThemes")}
        <CaretDownIcon size={14} weight="bold" />
      </button>
      {point ? (
        <PointerMenu point={point} side="bottom" label={t("tasks.allThemes")} onClose={() => setPoint(null)}>
          {options.map((option) => (
            <MenuRow
              key={option.id ?? "all"}
              Icon={option.id === value ? CheckIcon : option.Icon}
              label={option.name}
              onClick={() => {
                onPick(option.id);
                setPoint(null);
              }}
            />
          ))}
        </PointerMenu>
      ) : null}
    </>
  );
}

function LookNow({ agent, title }: { agent: PersonalAgentState; title: string }) {
  const { t, locale } = useI18n();
  const run = useAgentMutation(() => personalAgentApi.run("check"));
  const looking = run.isPending || agent.now.some((item) => item.conversationId === agent.homeConversationId);
  const next = nextRunAt(agent.upcoming);
  const time = next
    ? upcomingLabel(next, {
        locale,
        timeZone: agent.timeZone,
        now: new Date(),
        dayLabel: (day) => t("personalAgent.next.day", { day }),
      })
    : null;
  return (
    <EmptyState icon={<TasksIcon size={26} />} title={title}>
      <p className="sub2">{time ? t("tasks.noneHelp", { time }) : t("tasks.noneHelpPaused")}</p>
      {agent.status === "on" ? (
        <button type="button" className="btn" disabled={looking} onClick={() => run.mutate(undefined)}>
          {looking ? <CircleNotchIcon size={15} className="spin" /> : null}
          {t(looking ? "tasks.looking" : "personalAgent.now.checkNow")}
        </button>
      ) : null}
      {run.isError ? (
        <p className="help err" role="alert">
          {t(`tasks.agentError.${agentErrorCode(run.error)}`)}
        </p>
      ) : null}
    </EmptyState>
  );
}

function isEmpty(list: TaskList, view: TaskView, dismissed: number): boolean {
  if (view === "scheduled") return list.scheduled.length === 0;
  if (view === "suggested") return list.suggested.length + dismissed === 0;
  const { waiting, suggested, moving, scheduled, done } = list;
  return waiting.length + suggested.length + moving.length + scheduled.length + done.length + dismissed === 0;
}

export function TasksScreen() {
  const { t, plural } = useI18n();
  const [params] = useSearchParams();
  const tasks = useTasks();
  const agentQuery = usePersonalAgent();
  const agent = agentQuery.data && agentQuery.data.status !== "off" ? agentQuery.data : null;
  const view: TaskView = agent ? taskViewOf(params.get("view")) : "scheduled";
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const [theme, setTheme] = useState<string | null>(null);
  const [search, setSearch] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<DismissedSuggestion[]>([]);
  const all = taskList(agent, tasks.data ?? [], new Date());
  const themed = (agent?.themes.length ?? 0) > 0;
  const filtering = theme !== null || Boolean(search?.trim());
  const list = filterTasks(all, { theme, text: search ?? "" }, agent);
  const suggestions = withDismissed(list.suggested, filtering ? [] : dismissed);
  const suggestedCount = all.suggested.filter(
    (item) => !dismissed.some((entry) => entry.item.suggestion.id === item.suggestion.id),
  ).length;
  const loading = tasks.isLoading || agentQuery.isLoading;

  const needs = all.waiting.length > 0 ? plural("tasks.lead.needs", all.waiting.length) : null;
  const suggested = suggestedCount > 0 ? plural("tasks.lead.suggested", suggestedCount) : null;
  const lead = !agent
    ? t("tasks.subtitle")
    : needs && suggested
      ? t("tasks.lead.both", { needs, suggested })
      : (needs ?? suggested ?? t("tasks.lead.none"));
  const counts: Record<TaskView, number> = { all: 0, suggested: suggestedCount, scheduled: all.scheduled.length };

  const suggestionRows = suggestions.map(({ item, dismissed: gone }, index) => (
    <SuggestionRow
      key={item.suggestion.id}
      item={item}
      themed={themed}
      dismissed={gone}
      onDismiss={() => setDismissed((current) => [...current, { item, index }])}
      onRestore={() =>
        setDismissed((current) => current.filter((entry) => entry.item.suggestion.id !== item.suggestion.id))
      }
    />
  ));

  let body;
  if (loading)
    body = (
      <>
        <LoadingNote />
        <TasksSkeleton />
      </>
    );
  else if (tasks.error) body = <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />;
  else if (isEmpty(list, view, filtering ? 0 : dismissed.length)) {
    if (filtering)
      body = (
        <EmptyState icon={<SearchIcon size={26} />} title={t("tasks.noMatch")}>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setTheme(null);
              setSearch(null);
            }}
          >
            {t("tasks.clearFilters")}
          </button>
        </EmptyState>
      );
    else if (agent && view !== "scheduled")
      body = <LookNow agent={agent} title={t(view === "suggested" ? "tasks.noneSuggested" : "tasks.none")} />;
    else
      body = (
        <EmptyState icon={<AlarmIcon size={26} />} title={t("tasks.empty")}>
          <p className="sub2">{t("tasks.emptyHelp")}</p>
          <button type="button" className={agent ? "btn" : "btn p"} onClick={() => setEditing("new")}>
            <PlusIcon size={15} />
            {t("tasks.new")}
          </button>
        </EmptyState>
      );
  } else if (view === "scheduled")
    body = (
      <>
        <TaskSection>
          {list.scheduled.map((item) => (
            <ScheduledTask key={item.task.id} item={item} themed={themed} onEdit={() => setEditing(item.task)} />
          ))}
        </TaskSection>
        <p className="tl-zone">{t("tasks.timeZone", { zone: browserTimeZone() })}</p>
      </>
    );
  else if (view === "suggested") body = <TaskSection>{suggestionRows}</TaskSection>;
  else
    body = (
      <>
        {list.waiting.length > 0 ? (
          <TaskSection title={t("tasks.group.waiting")}>
            {list.waiting.map((item) => (
              <WaitingRow key={item.id} item={item} themed={themed} />
            ))}
          </TaskSection>
        ) : null}
        {suggestionRows.length > 0 ? (
          <TaskSection title={t("tasks.group.suggested")}>{suggestionRows}</TaskSection>
        ) : null}
        {list.moving.length > 0 ? (
          <TaskSection title={t("tasks.group.moving")}>
            {list.moving.map((item) => (
              <MovingRow key={item.subject.id} item={item} themed={themed} />
            ))}
          </TaskSection>
        ) : null}
        {list.scheduled.length > 0 ? (
          <TaskSection title={t("tasks.group.scheduled")}>
            {list.scheduled.map((item) => (
              <ScheduledSummaryRow key={item.task.id} item={item} themed={themed} to={viewLink("scheduled")} />
            ))}
          </TaskSection>
        ) : null}
        <DoneToday subjects={list.done} />
      </>
    );

  return (
    <main className="main">
      <div className="scroll">
        <div className="tasks-page">
          <h1 className="tl-h1">{t("tasks.title")}</h1>
          <p className="tl-lead">{loading ? <SkeletonText width={280} /> : lead}</p>
          <div className="tl-bar">
            {agent ? (
              <nav className="tl-views" aria-label={t("tasks.view.label")}>
                {taskViews.map((item) => (
                  <Link
                    key={item}
                    to={viewLink(item)}
                    replace
                    className={item === view ? "tl-view on" : "tl-view"}
                    aria-current={item === view ? "page" : undefined}
                  >
                    {t(`tasks.view.${item}`)}
                    {counts[item] > 0 ? <span className="tl-count">{counts[item]}</span> : null}
                  </Link>
                ))}
              </nav>
            ) : null}
            <span className="sp" />
            {themed ? <ThemeFilter themes={agent?.themes ?? []} value={theme} onPick={setTheme} /> : null}
            <button
              type="button"
              className="tl-round"
              aria-label={t(search === null ? "tasks.search" : "tasks.searchClose")}
              aria-expanded={search !== null}
              onClick={() => setSearch(search === null ? "" : null)}
            >
              {search === null ? <SearchIcon size={16} weight="bold" /> : <XIcon size={16} weight="bold" />}
            </button>
            {!agent && !loading ? (
              <button type="button" className="btn" onClick={() => setEditing("new")}>
                <PlusIcon size={14} weight="bold" />
                {t("tasks.new")}
              </button>
            ) : null}
          </div>
          {search !== null ? (
            <input
              className="tl-search"
              type="search"
              autoFocus
              value={search}
              placeholder={t("tasks.search")}
              aria-label={t("tasks.search")}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setSearch(null);
              }}
            />
          ) : null}
          {agent ? <AskTask agent={agent} themeId={theme} onForm={() => setEditing("new")} /> : null}
          {body}
        </div>
      </div>
      {editing ? <TaskEditor task={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </main>
  );
}
