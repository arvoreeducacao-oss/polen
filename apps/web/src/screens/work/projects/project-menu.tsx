import { PencilSimpleIcon, PushPinIcon, PushPinSlashIcon, TrashIcon } from "../../../components/icons.tsx";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { ProjectSummary } from "@polen/shared";
import { MenuConfirm, MenuRow, PointerMenu, type MenuPoint } from "../../../components/pointer-menu.tsx";
import { RenameField } from "../../../components/rename-field.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { projectApi } from "./api.ts";
import { useRefreshProjects } from "./project-changes.ts";

export const projectNameLimit = 80;

type ProjectAction = { kind: "pin"; pinned: boolean } | { kind: "delete" };

export function ProjectMenu({
  project,
  point,
  current,
  onRename,
  onClose,
}: {
  project: Pick<ProjectSummary, "id" | "name" | "pinned">;
  point: MenuPoint;
  current: boolean;
  onRename: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const refresh = useRefreshProjects();
  const [confirming, setConfirming] = useState(false);
  const action = useMutation({
    mutationFn: async (action: ProjectAction) => {
      if (action.kind === "delete") await projectApi.remove(project.id);
      else await projectApi.update(project.id, { pinned: action.pinned });
    },
    onSuccess: (_, done) => {
      if (current && done.kind === "delete") navigate("/projects");
      refresh();
      onClose();
    },
  });
  return (
    <PointerMenu
      point={point}
      label={t("work.project.more")}
      side="bottom"
      className="conversation-menu"
      onClose={onClose}
    >
      {confirming ? (
        <MenuConfirm
          text={t("work.project.deleteConfirm", { name: project.name })}
          cancel={t("common.cancel")}
          confirm={t("work.project.delete")}
          busy={action.isPending}
          onCancel={onClose}
          onConfirm={() => action.mutate({ kind: "delete" })}
        />
      ) : (
        <>
          <MenuRow
            Icon={PencilSimpleIcon}
            label={t("work.project.rename")}
            onClick={() => {
              onClose();
              onRename();
            }}
          />
          <MenuRow
            Icon={project.pinned ? PushPinSlashIcon : PushPinIcon}
            label={t(project.pinned ? "work.project.unpin" : "work.project.pin")}
            disabled={action.isPending}
            onClick={() => action.mutate({ kind: "pin", pinned: !project.pinned })}
          />
          <div className="divider" role="separator" />
          <MenuRow
            Icon={TrashIcon}
            label={t("work.project.delete")}
            danger
            disabled={action.isPending}
            onClick={() => setConfirming(true)}
          />
        </>
      )}
      {action.isError ? (
        <p className="pointer-menu-error" role="alert">
          {t("chat.archiveFailed")}
        </p>
      ) : null}
    </PointerMenu>
  );
}

export function ProjectRename({
  project,
  onDone,
  className,
}: {
  project: Pick<ProjectSummary, "id" | "name">;
  onDone: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  const refresh = useRefreshProjects();
  return (
    <RenameField
      value={project.name}
      label={t("work.project.nameLabel")}
      maxLength={projectNameLimit}
      className={className}
      onSave={async (name) => {
        await projectApi.update(project.id, { name });
        refresh();
      }}
      onDone={onDone}
    />
  );
}
