import { CaretRightIcon, CheckIcon, PlusIcon } from "@phosphor-icons/react";
import { PlugIcon, StackIcon } from "../../../components/icons.tsx";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router";
import { agentSubjectLink, agentThemeLink, type AgentSubject, type PersonalAgentState } from "@polen/shared";
import { RastroSeal } from "../../../components/rastro.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { useAgentAccess } from "../api.ts";
import { personalAgentApi, useAgentMutation } from "./api.ts";
import { subjectGroups, subjectStatus, themeGroups, type ThemeGroup } from "./model.ts";
import { SubjectIcon } from "./subject-icon.tsx";
import { NewTheme } from "./themes.tsx";

function useSubjectLine(running: ReadonlySet<string>) {
  const { t } = useI18n();
  return (subject: AgentSubject) => {
    const status = subjectStatus(subject, running.has(subject.conversationId));
    return {
      text: status.statusLine ?? t(status.label),
      className: status.tone === "plain" ? "" : status.tone,
    };
  };
}

function NewSubject({ themeId = null }: { themeId?: string | null }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const create = useAgentMutation(personalAgentApi.createSubject);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    if (!name) return;
    create.mutate(
      { title: name, themeId },
      {
        onSuccess: (subject) => {
          setTitle("");
          setOpen(false);
          navigate(agentSubjectLink(subject.id));
        },
      },
    );
  };
  if (!open)
    return (
      <button type="button" className="pa-new" onClick={() => setOpen(true)} data-el="new-subject">
        <PlusIcon size={16} weight="bold" aria-hidden="true" />
        {t("personalAgent.newSubject")}
      </button>
    );
  return (
    <form className="pa-new-form" onSubmit={submit}>
      <input
        className="field"
        value={title}
        maxLength={120}
        autoFocus
        aria-label={t("personalAgent.newSubjectName")}
        placeholder={t("personalAgent.newSubjectName")}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      />
      <button className="btn sm p" type="submit" disabled={!title.trim() || create.isPending}>
        {t("personalAgent.newSubjectCreate")}
      </button>
      {create.isError ? (
        <p className="help err" role="alert">
          {t("personalAgent.newSubjectFailed")}
        </p>
      ) : null}
    </form>
  );
}

const openThemesKey = "polen.agent.themes";

function useOpenThemes(): [(id: string) => boolean | undefined, (id: string, open: boolean) => void] {
  const [chosen, setChosen] = useState<Record<string, boolean>>(() => {
    try {
      const stored: unknown = JSON.parse(window.localStorage.getItem(openThemesKey) ?? "{}");
      return stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  const set = (id: string, open: boolean) => {
    const next = { ...chosen, [id]: open };
    setChosen(next);
    try {
      window.localStorage.setItem(openThemesKey, JSON.stringify(next));
    } catch {
      return;
    }
  };
  return [(id) => (Object.hasOwn(chosen, id) ? chosen[id] === true : undefined), set];
}

function ThemeBlock({
  group,
  active,
  open,
  onToggle,
  children,
}: {
  group: ThemeGroup;
  active: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { t, plural } = useI18n();
  const { theme, subjects, waiting } = group;
  return (
    <section aria-label={theme.name} data-el={`theme-${theme.id}`}>
      <div className={active ? "pa-theme on" : "pa-theme"}>
        <Link to={agentThemeLink(theme.id)} className="pa-theme-link" aria-current={active ? "page" : undefined}>
          <span className="pa-emoji" aria-hidden="true">
            {theme.emoji}
          </span>
          <span className="pa-theme-title">{theme.name}</span>
          {waiting > 0 ? (
            <span className="pa-count" title={plural("personalAgent.homeCard.needs", waiting)}>
              {waiting}
            </span>
          ) : null}
        </Link>
        <button
          type="button"
          className="pa-theme-toggle"
          aria-expanded={open}
          aria-label={t("personalAgent.theme.show", { name: theme.name })}
          onClick={onToggle}
        >
          <CaretRightIcon size={13} weight="bold" aria-hidden="true" />
        </button>
      </div>
      {!open ? null : subjects.length === 0 ? (
        <p className="pa-theme-empty">{t("personalAgent.theme.empty")}</p>
      ) : (
        children
      )}
    </section>
  );
}

export function SubjectsColumn({
  agent,
  running,
  statusLine,
  subjectId,
  themeId,
}: {
  agent: PersonalAgentState;
  running: ReadonlySet<string>;
  statusLine: string;
  subjectId: string | null;
  themeId: string | null;
}) {
  const { t, plural } = useI18n();
  const line = useSubjectLine(running);
  const { subjects, themes, timeZone } = agent;
  const groups = subjectGroups(subjects, { now: new Date(), timeZone });
  const themed = themeGroups(themes, subjects);
  const company = useAgentAccess();
  const [openTheme, setOpenTheme] = useOpenThemes();
  const [showDone, setShowDone] = useState(false);
  const activeTheme = themeId ?? subjects.find((subject) => subject.id === subjectId)?.themeId ?? null;
  const all = subjectId === null && themeId === null;
  const needs = groups.needsYou.length;
  const item = (subject: AgentSubject, inTheme = false) => (
    <NavLink
      key={subject.id}
      to={agentSubjectLink(subject.id)}
      className={`pa-ci${inTheme ? " in-theme" : ""}${subject.id === subjectId ? " on" : ""}`}
      data-el={`subject-${subject.id}`}
    >
      {inTheme ? null : (
        <span className="pa-ci-icon">
          <SubjectIcon icon={subject.icon} />
        </span>
      )}
      <span className="pa-ci-text">
        <span className="pa-ci-title">{subject.title}</span>
        <span className={`pa-ci-line ${line(subject).className}`}>{line(subject).text}</span>
      </span>
    </NavLink>
  );
  return (
    <nav className="pa-subjects" aria-label={t("personalAgent.subjects")} data-el="subjects">
      <div className="pa-subjects-head">
        <RastroSeal size={34} radius={999} />
        <div className="pa-subjects-name">
          {t("personalAgent.home")}
          <span>{statusLine}</span>
        </div>
        <Link
          to="/agents/me/connectors"
          className="pa-icon-link pa-settings-link"
          aria-label={t("personalAgent.settings.open")}
          title={t("personalAgent.settings.open")}
          data-el="open-connectors"
        >
          <PlugIcon size={18} weight="bold" />
        </Link>
      </div>
      <div className="pa-subjects-scroll">
        <Link to="/agents" className={`pa-ci${all ? " on" : ""}`} data-el="subject-all">
          <span className="pa-ci-icon">
            <StackIcon size={15} weight="bold" aria-hidden="true" />
          </span>
          <span className="pa-ci-text">
            <span className="pa-ci-title">{t("personalAgent.all")}</span>
            <span className={needs > 0 ? "pa-ci-line need" : "pa-ci-line"}>
              {needs > 0 ? plural("personalAgent.homeCard.needs", needs) : t("personalAgent.allHint")}
            </span>
          </span>
        </Link>
        {themes.length > 0 ? (
          <>
            {themed.themes.map((group) => {
              const open = openTheme(group.theme.id) ?? (group.waiting > 0 || group.theme.id === activeTheme);
              return (
                <ThemeBlock
                  key={group.theme.id}
                  group={group}
                  active={group.theme.id === themeId}
                  open={open}
                  onToggle={() => setOpenTheme(group.theme.id, !open)}
                >
                  {group.subjects.map((subject) => item(subject, true))}
                </ThemeBlock>
              );
            })}
            {themed.loose.length > 0 ? (
              <>
                <div className="pa-group">{t("personalAgent.theme.loose")}</div>
                {themed.loose.map((subject) => item(subject))}
              </>
            ) : null}
            <NewSubject themeId={themeId} />
            <NewTheme />
            {groups.done.length > 0 ? (
              <>
                <button
                  type="button"
                  className="pa-done-toggle"
                  aria-expanded={showDone}
                  onClick={() => setShowDone((shown) => !shown)}
                  data-el="done-today"
                >
                  <CheckIcon size={15} weight="bold" aria-hidden="true" />
                  {t("personalAgent.group.done")}
                  <span>{groups.done.length}</span>
                </button>
                {showDone ? groups.done.map((subject) => item(subject)) : null}
              </>
            ) : null}
          </>
        ) : (
          <>
            {needs > 0 ? (
              <>
                <div className="pa-group">
                  {t("personalAgent.group.needsYou")} <span className="pa-count">{needs}</span>
                </div>
                {groups.needsYou.map((subject) => item(subject))}
              </>
            ) : null}
            {groups.moving.length > 0 ? (
              <>
                <div className="pa-group">{t("personalAgent.group.moving")}</div>
                {groups.moving.map((subject) => item(subject))}
              </>
            ) : null}
            {groups.done.length > 0 ? (
              <>
                <div className="pa-group">{t("personalAgent.group.done")}</div>
                {groups.done.map((subject) => item(subject))}
              </>
            ) : null}
            <NewSubject />
            <NewTheme />
          </>
        )}
      </div>
      {company.allowed ? (
        <Link to="/agents/company" className="pa-company" data-el="company-agents">
          {t("personalAgent.companyAgents")}
          <CaretRightIcon size={13} weight="bold" aria-hidden="true" />
        </Link>
      ) : null}
    </nav>
  );
}
