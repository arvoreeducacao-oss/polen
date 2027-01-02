import { CaretRightIcon, DotsThreeIcon, PlusIcon } from "@phosphor-icons/react";
import { SearchIcon, StackIcon } from "../../components/icons.tsx";
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { agentThemeLink, type AgentDone, type AgentTheme } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { isToday, subjectGroups } from "../../screens/agents/personal/model.ts";
import { ThemeRemoved } from "../../screens/agents/personal/themes.tsx";
import { useUndo } from "../../screens/agents/personal/use-undo.ts";
import { useBackCloses } from "../back-guard.tsx";
import { FindLine } from "../find-line.tsx";
import { PhoneRoom } from "../room.tsx";
import { useKeptScroll } from "../scroller.ts";
import { Segments } from "../segments.tsx";
import { PhoneBlank } from "../states.tsx";
import { feel } from "../touch.ts";
import { DoneRow, type UndoDone } from "./done-alone.tsx";
import { NewInAgent } from "./new-in-agent.tsx";
import { openSubjects } from "./subject-glance.ts";
import { SubjectRows } from "./subject-rows.tsx";
import { foundSubjects, openSections, type SubjectSection } from "./subject-sections.ts";
import { PhoneSubjectsLoading } from "./subjects-loading.tsx";
import { PhoneThemeProposal } from "./theme-proposal.tsx";
import { EditThemeSheet } from "./theme-sheet.tsx";
import { WithAgent, type ReadyAgent } from "./with-agent.tsx";
import "../../screens/agents/personal/personal-agent.css";
import "../asks/asks.css";
import "./agent.css";

const showParam = "show";

const headings = {
  needs: "personalAgent.group.needsYou",
  moving: "personalAgent.group.moving",
  loose: "personalAgent.theme.loose",
} as const;

function ThemeOptions({ theme }: { theme: AgentTheme }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  return (
    <>
      <button
        type="button"
        className="ph-hit ph-section-more"
        aria-label={t("personalAgent.theme.more", { name: theme.name })}
        aria-haspopup="dialog"
        onClick={() => {
          feel("tap");
          setEditing(true);
        }}
        data-el="theme-more"
      >
        <DotsThreeIcon size={22} weight="bold" aria-hidden="true" />
      </button>
      {editing ? <EditThemeSheet theme={theme} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

function Section({ agent, section }: { agent: ReadyAgent; section: SubjectSection }) {
  const { t, plural } = useI18n();
  const { theme, subjects, waiting } = section;
  const titleId = `ph-subjects-${section.id}`;
  const count = subjects.length > 0 ? <span className="ph-section-count num">{subjects.length}</span> : null;
  return (
    <section aria-labelledby={titleId} data-el={theme ? `theme-${theme.id}` : section.kind}>
      <div className="ph-section">
        {theme ? (
          <>
            <h2 id={titleId}>
              <Link
                className="ph-section-link"
                to={agentThemeLink(theme.id)}
                draggable={false}
                onClick={() => feel("tap")}
              >
                <span className="ph-cut">{theme.name}</span>
                {count}
                <CaretRightIcon size={14} weight="bold" className="ph-faint" aria-hidden="true" />
              </Link>
            </h2>
            <ThemeOptions theme={theme} />
          </>
        ) : (
          <>
            <h2 id={titleId}>{t(headings[section.kind === "theme" ? "loose" : section.kind])}</h2>
            {count}
          </>
        )}
      </div>
      {subjects.length > 0 ? (
        <SubjectRows agent={agent} subjects={subjects} />
      ) : (
        <p className="ph-help">
          {waiting > 0 ? plural("personalAgent.homeCard.needs", waiting) : t("personalAgent.theme.empty")}
        </p>
      )}
    </section>
  );
}

function OpenSubjects({ agent }: { agent: ReadyAgent }) {
  const { t } = useI18n();
  const sections = useMemo(() => openSections(agent.subjects, agent.themes), [agent.subjects, agent.themes]);
  const proposal = agent.themeProposal;
  if (sections.length === 0 && !proposal)
    return <PhoneBlank icon={<StackIcon size={30} weight="bold" />} title={t("personalAgent.noSubjects")} />;
  return (
    <>
      {proposal ? (
        <div className="ph-asks">
          <PhoneThemeProposal key={proposal.id} proposal={proposal} subjects={agent.subjects} />
        </div>
      ) : null}
      {sections.map((section) => (
        <Section key={section.id} agent={agent} section={section} />
      ))}
    </>
  );
}

function doneToday(agent: ReadyAgent): AgentDone[] {
  const today = { now: new Date(), timeZone: agent.timeZone };
  return agent.done.filter((entry) => !entry.undoneAt && entry.kind !== "theme" && isToday(entry.at, today));
}

function EndedToday({ agent, undo }: { agent: ReadyAgent; undo: UndoDone }) {
  const { t } = useI18n();
  const { done } = subjectGroups(agent.subjects, { now: new Date(), timeZone: agent.timeZone });
  const alone = doneToday(agent);
  if (done.length + alone.length === 0) return <PhoneBlank title={t("personalAgent.noDone")} />;
  return (
    <section aria-labelledby="ph-subjects-done">
      <div className="ph-section">
        <h2 id="ph-subjects-done">{t("personalAgent.group.done")}</h2>
        <span className="ph-section-count num">{done.length + alone.length}</span>
      </div>
      {undo.error ? (
        <p className="ph-error" role="alert">
          {undo.error}
        </p>
      ) : null}
      {done.length > 0 ? <SubjectRows agent={agent} subjects={done} /> : null}
      {alone.length > 0 ? (
        <ul className="ph-chats ph-done-list">
          {alone.map((entry) => (
            <DoneRow key={entry.id} entry={entry} onUndo={undo.undo} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Found({ agent, query }: { agent: ReadyAgent; query: string }) {
  const { t } = useI18n();
  const found = useMemo(() => foundSubjects(agent, query), [agent, query]);
  if (!query.trim()) return null;
  if (found.length === 0)
    return (
      <PhoneBlank title={t("phoneScreens.search.nothing", { query })} text={t("phoneScreens.search.nothingHelp")} />
    );
  return <SubjectRows agent={agent} subjects={found} />;
}

function Subjects({ agent }: { agent: ReadyAgent }) {
  const { t } = useI18n();
  const undo = useUndo();
  const [params, setParams] = useSearchParams();
  const show = params.get(showParam) === "done" ? "done" : "open";
  const [query, setQuery] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const finding = query !== null;
  const stopFinding = useCallback(() => setQuery(null), []);
  useBackCloses(finding, stopFinding);
  useKeptScroll(`subjects:${show}`, !finding);
  if (finding)
    return (
      <PhoneRoom
        key="find"
        top={
          <FindLine
            label={t("phoneScreens.agent.subjects.find")}
            query={query}
            onQuery={setQuery}
            onClose={stopFinding}
          />
        }
      >
        <h1 className="sr-only">{t("personalAgent.subjects")}</h1>
        <Found agent={agent} query={query} />
      </PhoneRoom>
    );
  return (
    <PhoneRoom
      refreshes
      key="list"
      parent="/agents"
      actions={
        <div className="ph-room-duo ph-glass">
          <button
            type="button"
            aria-label={t("phoneScreens.agent.subjects.find")}
            onClick={() => {
              feel("tap");
              setQuery("");
            }}
            data-el="subjects-find"
          >
            <SearchIcon size={22} weight="bold" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={t("personalAgent.newSubjectCreate")}
            aria-haspopup="dialog"
            onClick={() => {
              feel("tap");
              setAdding(true);
            }}
            data-el="subjects-add"
          >
            <PlusIcon size={22} weight="bold" aria-hidden="true" />
          </button>
        </div>
      }
    >
      <h1 className="ph-room-name">{t("personalAgent.subjects")}</h1>
      <Segments
        label={t("personalAgent.tabs.label")}
        value={show}
        options={[
          { value: "open", label: t("personalAgent.tabs.open"), count: openSubjects(agent) },
          { value: "done", label: t("personalAgent.tabs.done") },
        ]}
        onPick={(next) =>
          setParams(
            (current) => {
              const changed = new URLSearchParams(current);
              if (next === "done") changed.set(showParam, next);
              else changed.delete(showParam);
              return changed;
            },
            { replace: true },
          )
        }
      />
      <ThemeRemoved />
      {show === "open" ? <OpenSubjects agent={agent} /> : <EndedToday agent={agent} undo={undo} />}
      {adding ? <NewInAgent onClose={() => setAdding(false)} /> : null}
    </PhoneRoom>
  );
}

export function PhoneSubjectsScreen() {
  return (
    <WithAgent parent="/agents" loading={<PhoneSubjectsLoading />}>
      {(agent) => <Subjects agent={agent} />}
    </WithAgent>
  );
}
