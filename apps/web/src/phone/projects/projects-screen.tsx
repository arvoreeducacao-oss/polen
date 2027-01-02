import { CaretRightIcon, MagnifyingGlassIcon, PlusIcon, PushPinIcon } from "@phosphor-icons/react";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import type { ProjectSummary } from "@polen/shared";
import { projectsMatching } from "../../components/conversation-project-dialog.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { projectApi, useProjects } from "../../screens/work/projects/api.ts";
import { useRefreshProjects } from "../../screens/work/projects/project-changes.ts";
import { projectNameLimit } from "../../screens/work/projects/project-menu.tsx";
import { useBackCloses } from "../back-guard.tsx";
import { FindLine } from "../find-line.tsx";
import { ProjectsIcon } from "../../components/icons.tsx";
import { heldRowOf, ItemMenu, type HeldRow } from "../item-menu.tsx";
import { PhoneRoom } from "../room.tsx";
import { useRowTouch } from "../row-touch.ts";
import { useKeptScroll } from "../scroller.ts";
import { Sheet } from "../sheet.tsx";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { projectPath } from "./paths.ts";
import { useProjectActions } from "./project-actions.tsx";
import "./projects.css";

const descriptionLimit = 300;

function NewProjectForm({ onMade }: { onMade: (id: string) => void }) {
  const { t } = useI18n();
  const refresh = useRefreshProjects();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || state === "saving") return;
    setState("saving");
    try {
      const { project } = await projectApi.create({ name: name.trim(), description: description.trim() });
      feel("done");
      refresh();
      onMade(project.id);
    } catch {
      feel("wrong");
      setState("failed");
    }
  };
  return (
    <form className="ph-project-form" onSubmit={(event) => void create(event)}>
      <input
        className="ph-field"
        data-first-focus
        aria-label={t("work.projects.name")}
        placeholder={t("work.projects.name")}
        enterKeyHint="next"
        maxLength={projectNameLimit}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <input
        className="ph-field"
        aria-label={t("work.projects.description")}
        placeholder={t("work.projects.description")}
        enterKeyHint="done"
        maxLength={descriptionLimit}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
      />
      {state === "failed" ? (
        <p className="ph-error" role="alert">
          {t("common.somethingWrong")}
        </p>
      ) : null}
      <button className="ph-bt go full" disabled={!name.trim() || state === "saving"}>
        {t("work.projects.create")}
      </button>
    </form>
  );
}

function NewProjectSheet({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const made = useRef<string | null>(null);
  return (
    <Sheet
      title={t("work.projects.createTitle")}
      onClose={() => {
        onClose();
        if (made.current) void navigate(projectPath(made.current));
      }}
    >
      {(close) => (
        <NewProjectForm
          onMade={(id) => {
            made.current = id;
            close();
          }}
        />
      )}
    </Sheet>
  );
}

function ProjectWords({ project }: { project: ProjectSummary }) {
  const { t, plural } = useI18n();
  const holds = [
    plural("work.projects.chats", project.chatCount),
    ...(project.fileCount > 0 ? [plural("work.project.filesCount", project.fileCount)] : []),
  ];
  return (
    <>
      <span className="ph-tile" aria-hidden="true">
        <ProjectsIcon size={20} weight="fill" />
      </span>
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{project.name}</span>
        <span className="ph-item-line ph-cut">{holds.join(", ")}</span>
      </span>
      {project.pinned ? (
        <PushPinIcon
          size={16}
          weight="fill"
          className="ph-faint"
          role="img"
          aria-label={t("phoneScreens.projects.pinned")}
        />
      ) : null}
    </>
  );
}

function ProjectRow({ project, onHold }: { project: ProjectSummary; onHold: (row: HeldRow) => void }) {
  const touch = useRowTouch({ onHold: (row) => onHold(heldRowOf(row)) });
  return (
    <li className="ph-led" {...touch}>
      <Link className="ph-item" to={projectPath(project.id)} draggable={false} onClick={() => feel("tap")}>
        <ProjectWords project={project} />
        <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
      </Link>
    </li>
  );
}

export function ProjectList({ projects }: { projects: ProjectSummary[] }) {
  const { t } = useI18n();
  const actions = useProjectActions();
  const [held, setHeld] = useState<{ project: ProjectSummary; row: HeldRow } | null>(null);
  const letGo = useCallback(() => setHeld(null), []);
  return (
    <>
      <ul className="ph-project-list">
        {projects.map((project) => (
          <ProjectRow key={project.id} project={project} onHold={(row) => setHeld({ project, row })} />
        ))}
      </ul>
      {held ? (
        <ItemMenu
          label={t("work.project.more")}
          row={held.row}
          lifted={
            <div className="ph-item">
              <ProjectWords project={held.project} />
            </div>
          }
          entries={actions.entries(held.project)}
          onClose={letGo}
        />
      ) : null}
      {actions.sheets}
    </>
  );
}

function FindProjects({ projects, onClose }: { projects: ProjectSummary[]; onClose: () => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  useBackCloses(true, onClose);
  const found = projectsMatching(projects, query);
  return (
    <PhoneRoom
      top={<FindLine label={t("phoneScreens.add.projectSearch")} query={query} onQuery={setQuery} onClose={onClose} />}
    >
      <h1 className="sr-only">{t("work.projects.title")}</h1>
      {found.length > 0 ? <ProjectList projects={found} /> : <PhoneBlank title={t("chat.move.noMatch")} />}
    </PhoneRoom>
  );
}

export function PhoneProjectsScreen() {
  const { t } = useI18n();
  const projects = useProjects();
  const [finding, setFinding] = useState(false);
  const [creating, setCreating] = useState(false);
  const stopFinding = useCallback(() => setFinding(false), []);
  const list = projects.data;
  useKeptScroll("projects", list !== undefined && !finding);
  if (finding && list) return <FindProjects key="find" projects={list} onClose={stopFinding} />;
  const create = () => {
    feel("tap");
    setCreating(true);
  };
  return (
    <PhoneRoom
      refreshes
      key="list"
      actions={
        <div className="ph-room-duo ph-glass">
          <button
            type="button"
            aria-label={t("phoneScreens.add.projectSearch")}
            disabled={!list?.length}
            onClick={() => {
              feel("tap");
              setFinding(true);
            }}
          >
            <MagnifyingGlassIcon size={22} weight="bold" aria-hidden="true" />
          </button>
          <button type="button" aria-label={t("work.projects.new")} aria-haspopup="dialog" onClick={create}>
            <PlusIcon size={22} weight="bold" aria-hidden="true" />
          </button>
        </div>
      }
    >
      <h1 className="ph-room-name">{t("work.projects.title")}</h1>
      {projects.isLoading ? (
        <PhoneListSkeleton label={t("common.loading")} />
      ) : !list ? (
        <PhoneListError
          error={projects.error}
          title={t("phoneScreens.projects.failed")}
          text={t("phoneScreens.projects.failedHelp")}
          onRetry={() => projects.refetch()}
        />
      ) : list.length === 0 ? (
        <PhoneBlank
          icon={<ProjectsIcon size={30} weight="bold" />}
          title={t("work.projects.empty")}
          text={t("work.projects.emptyHelp")}
        >
          <button type="button" className="ph-bt go" onClick={create}>
            {t("work.projects.new")}
          </button>
        </PhoneBlank>
      ) : (
        <>
          <p className="ph-room-line">{t("work.projects.subtitle")}</p>
          <ProjectList projects={list} />
        </>
      )}
      {creating ? <NewProjectSheet onClose={() => setCreating(false)} /> : null}
    </PhoneRoom>
  );
}
