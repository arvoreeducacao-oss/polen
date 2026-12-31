import { ArrowSquareOutIcon, FolderSimplePlusIcon } from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";
import type { Conversation } from "@polen/shared";
import { newProjectName, useMoveToProject } from "../../components/conversation-project-dialog.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { ProjectPage } from "../composer/add-pages.tsx";
import { OpenRow } from "../rows.tsx";
import { feel } from "../touch.ts";

const maxNameLength = 80;

export function ProjectChoice({
  chat,
  onOpen,
  onDone,
}: {
  chat: Pick<Conversation, "id" | "title" | "projectId">;
  onOpen?: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState<string | null>(null);
  const move = useMoveToProject(chat.id, () => {
    feel("done");
    onDone();
  });
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (name?.trim()) move.mutate({ kind: "new", name: name.trim() });
  };
  const failure = move.isError ? (
    <p className="ph-error" role="alert">
      {t("chat.move.failed")}
    </p>
  ) : null;
  if (name !== null)
    return (
      <form onSubmit={create}>
        <input
          className="ph-field"
          autoFocus
          aria-label={t("chat.move.projectName")}
          enterKeyHint="done"
          maxLength={maxNameLength}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {failure}
        <button className="ph-bt go full" disabled={!name.trim() || move.isPending}>
          {t("phoneScreens.chats.createAndMove")}
        </button>
      </form>
    );
  return (
    <fieldset className="ph-plain" disabled={move.isPending} aria-busy={move.isPending}>
      <div className="ph-sheet-rows">
        {onOpen ? <OpenRow icon={ArrowSquareOutIcon} label={t("work.project.openProject")} onOpen={onOpen} /> : null}
        <OpenRow
          icon={FolderSimplePlusIcon}
          label={t("chat.move.newProject")}
          onOpen={() => {
            move.reset();
            setName(newProjectName("", chat.title));
          }}
        />
      </div>
      <ProjectPage
        current={chat.projectId}
        onPick={(project) => {
          if (project?.id === chat.projectId || (!project && !chat.projectId)) onDone();
          else move.mutate(project ? { kind: "project", id: project.id } : { kind: "none" });
        }}
      />
      {failure}
    </fieldset>
  );
}
