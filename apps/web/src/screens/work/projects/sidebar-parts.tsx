import { DotsThreeIcon } from "@phosphor-icons/react";
import { ProjectsIcon } from "../../../components/icons.tsx";
import { useState } from "react";
import { Link, useMatch } from "react-router";
import type { ProjectSummary } from "@polen/shared";
import { menuPointOf, type MenuPoint } from "../../../components/pointer-menu.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { useProjects } from "./api.ts";
import { ProjectMenu, ProjectRename } from "./project-menu.tsx";

export type PinnedProject = Pick<ProjectSummary, "id" | "name" | "pinned">;

export function usePinnedProjects(): { projects: PinnedProject[]; activeId: string | null } {
  const projects = useProjects();
  const match = useMatch("/projects/:projectId/*");
  return {
    projects: (projects.data ?? []).filter((project) => project.pinned),
    activeId: match?.params.projectId ?? null,
  };
}

export function PinnedProjectRows({
  projects,
  activeId,
}: {
  projects: readonly PinnedProject[];
  activeId: string | null;
}) {
  const { t } = useI18n();
  const [menu, setMenu] = useState<{ project: PinnedProject; point: MenuPoint } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <>
      {projects.map((project) => {
        if (renaming === project.id)
          return <ProjectRename key={project.id} project={project} onDone={() => setRenaming(null)} />;
        const on = project.id === activeId;
        const open = menu?.project.id === project.id;
        return (
          <div
            key={project.id}
            className={`rec-row${on ? " on" : ""}${open ? " menu-open" : ""}`}
            data-el="pinned-project"
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu({ project, point: menuPointOf(event) });
            }}
          >
            <Link
              to={`/projects/${project.id}`}
              className="rec rec-link side-pin"
              title={project.name}
              aria-current={on ? "page" : undefined}
              onDoubleClick={(event) => {
                event.preventDefault();
                setRenaming(project.id);
              }}
            >
              <span
                className="files-type project"
                role="img"
                aria-label={t("files.type.project")}
                title={t("files.type.project")}
              >
                <ProjectsIcon size={13} weight="fill" />
              </span>
              <span className="rec-title">{project.name}</span>
            </Link>
            <button
              type="button"
              className="rec-more"
              aria-label={`${t("work.project.more")}: ${project.name}`}
              title={t("work.project.more")}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={(event) => {
                event.stopPropagation();
                setMenu({
                  project,
                  point: menuPointOf({ clientX: 0, clientY: 0, currentTarget: event.currentTarget }),
                });
              }}
            >
              <DotsThreeIcon size={16} weight="bold" />
            </button>
          </div>
        );
      })}
      {menu ? (
        <ProjectMenu
          project={menu.project}
          point={menu.point}
          current={menu.project.id === activeId}
          onRename={() => setRenaming(menu.project.id)}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </>
  );
}
