import { PlusIcon, PushPinIcon, XIcon } from "@phosphor-icons/react";
import { ChatIcon, ProjectsIcon } from "../../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { EmptyState, ErrorState, LoadingNote, SkeletonText } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { projectApi, projectKeys, useProjects } from "./api.ts";

function CreateProjectDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    dialog.current?.showModal();
    nameInput.current?.focus();
  }, []);

  const submit = async () => {
    if (!name.trim()) return;
    setBusy(true);
    setFailed(false);
    try {
      const { project } = await projectApi.create({ name: name.trim(), description: description.trim() });
      void client.invalidateQueries({ queryKey: projectKeys.all });
      navigate(`/projects/${project.id}`);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="work-dialog" onClose={onClose} aria-labelledby="create-project-title">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="row" style={{ marginBottom: 16 }}>
          <h2 className="h2" id="create-project-title">
            {t("work.projects.createTitle")}
          </h2>
          <span className="sp" />
          <button type="button" className="ib" aria-label={t("common.close")} onClick={onClose}>
            <XIcon size={16} />
          </button>
        </div>
        <label className="lbl" htmlFor="project-name">
          {t("work.projects.name")}
        </label>
        <div className="field">
          <input
            ref={nameInput}
            id="project-name"
            maxLength={80}
            value={name}
            placeholder={t("work.projects.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <label className="lbl" htmlFor="project-description" style={{ marginTop: 14 }}>
          {t("work.projects.description")}
        </label>
        <textarea
          id="project-description"
          className="work-textarea"
          rows={3}
          maxLength={300}
          value={description}
          placeholder={t("work.projects.descriptionPlaceholder")}
          onChange={(event) => setDescription(event.target.value)}
        />
        {failed ? (
          <p className="help err" role="alert">
            {t("common.somethingWrong")}
          </p>
        ) : null}
        <div className="row" style={{ justifyContent: "flex-end", marginTop: 18, gap: 8 }}>
          <button type="button" className="btn g" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!name.trim() || busy}>
            {t("work.projects.create")}
          </button>
        </div>
      </form>
    </dialog>
  );
}

const skeletonProjects = [
  { name: 150, description: "82%" },
  { name: 170, description: "70%" },
  { name: 120, description: "76%" },
];

function ProjectsSkeleton() {
  return (
    <div className="project-grid" aria-hidden="true">
      {skeletonProjects.map((project, index) => (
        <div key={index} className="card project-tile">
          <div className="row" style={{ gap: 10 }}>
            <span className="project-tile-icon skeleton-fill" />
            <span className="project-tile-name">
              <SkeletonText width={project.name} />
            </span>
          </div>
          <p className="project-tile-description">
            <SkeletonText width={project.description} />
          </p>
          <div className="project-tile-meta">
            <SkeletonText width={160} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ProjectsScreen() {
  const { t, plural, relativeTime } = useI18n();
  const client = useQueryClient();
  const projects = useProjects();
  const [creating, setCreating] = useState(false);
  const pin = useMutation({
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) => projectApi.update(id, { pinned }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: projectKeys.all });
    },
  });

  let body;
  if (projects.isLoading)
    body = (
      <>
        <LoadingNote />
        <ProjectsSkeleton />
      </>
    );
  else if (projects.error) body = <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />;
  else if (!projects.data?.length) {
    body = (
      <EmptyState icon={<ProjectsIcon size={26} />} title={t("work.projects.empty")}>
        <p className="sub2">{t("work.projects.emptyHelp")}</p>
        <button className="btn p" onClick={() => setCreating(true)}>
          <PlusIcon size={15} />
          {t("work.projects.new")}
        </button>
      </EmptyState>
    );
  } else {
    body = (
      <div className="project-grid">
        {projects.data.map((project) => (
          <div key={project.id} className={`card project-tile${project.pinned ? " pinned" : ""}`}>
            <Link to={`/projects/${project.id}`} className="project-tile-link">
              <div className="row" style={{ gap: 10 }}>
                <span className="project-tile-icon">
                  <ProjectsIcon size={18} />
                </span>
                <span className="project-tile-name">{project.name}</span>
              </div>
              {project.description ? <p className="project-tile-description">{project.description}</p> : null}
              <div className="project-tile-meta">
                <ChatIcon size={13} />
                {plural("work.projects.chats", project.chatCount)} ·{" "}
                {t("work.projects.updated", { time: relativeTime(project.lastActivityAt) })}
              </div>
            </Link>
            <button
              type="button"
              className={`ib project-tile-pin${project.pinned ? " on" : ""}`}
              aria-pressed={project.pinned}
              aria-label={t(project.pinned ? "work.project.unpin" : "work.project.pin")}
              title={t(project.pinned ? "work.project.unpin" : "work.project.pin")}
              disabled={pin.isPending && pin.variables?.id === project.id}
              onClick={() => pin.mutate({ id: project.id, pinned: !project.pinned })}
            >
              <PushPinIcon size={15} weight={project.pinned ? "fill" : "regular"} />
            </button>
          </div>
        ))}
      </div>
    );
  }

  return (
    <main className="main">
      <div className="top">
        <span className="sp" />
        {projects.isLoading || projects.data?.length ? (
          <button className="btn sm" onClick={() => setCreating(true)}>
            <PlusIcon size={14} />
            {t("work.projects.new")}
          </button>
        ) : null}
      </div>
      <div className="scroll">
        <div className="work-page">
          <h1 className="h1">{t("work.projects.title")}</h1>
          <p className="sub2" style={{ margin: "4px 0 20px" }}>
            {t("work.projects.subtitle")}
          </p>
          {body}
        </div>
      </div>
      {creating ? <CreateProjectDialog onClose={() => setCreating(false)} /> : null}
    </main>
  );
}
