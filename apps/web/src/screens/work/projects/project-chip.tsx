import { FolderSimpleIcon } from "@phosphor-icons/react";
import { Link } from "react-router";
import type { Conversation } from "@polen/shared";
import { useI18n } from "../../../lib/i18n.tsx";
import { useProject } from "./api.ts";

export function WorkChatHeader({ conversation }: { conversation: Conversation }) {
  const { t } = useI18n();
  const project = useProject(conversation.projectId);
  if (!conversation.projectId || !project.data) return null;
  return (
    <Link
      to={`/projects/${conversation.projectId}`}
      className="chip project-chip"
      title={t("work.project.openProject")}
      aria-label={t("work.project.inProject", { name: project.data.project.name })}
    >
      <FolderSimpleIcon size={14} />
      <span>{project.data.project.name}</span>
    </Link>
  );
}
