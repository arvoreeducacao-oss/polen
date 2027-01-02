import { PencilSimpleIcon, PushPinIcon, PushPinSlashIcon, TrashIcon } from "../../components/icons.tsx";
import { useCallback, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { ProjectSummary } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { projectApi } from "../../screens/work/projects/api.ts";
import { useRefreshProjects } from "../../screens/work/projects/project-changes.ts";
import { projectNameLimit } from "../../screens/work/projects/project-menu.tsx";
import { DeleteChoice } from "../chats/chat-actions.tsx";
import type { ItemMenuEntry } from "../item-menu.tsx";
import { NameForm } from "../name-form.tsx";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";

export type ActedProject = Pick<ProjectSummary, "id" | "name" | "pinned">;

type Step = { kind: "rename" | "delete"; project: ActedProject };

export function useProjectActions(onDeleted?: () => void): {
  entries: (project: ActedProject) => ItemMenuEntry[];
  sheets: ReactNode;
} {
  const { t } = useI18n();
  const refresh = useRefreshProjects();
  const [step, setStep] = useState<Step | null>(null);
  const close = useCallback(() => setStep(null), []);

  const setPin = async ({ id }: ActedProject, pinned: boolean) => {
    feel("pick");
    try {
      await projectApi.update(id, { pinned });
      showToast({ text: t(pinned ? "phoneScreens.projects.pinned" : "phoneScreens.projects.unpinned") });
    } catch {
      feel("wrong");
      showToast({ text: t("chat.archiveFailed") });
    }
    refresh();
  };

  const entries = (project: ActedProject): ItemMenuEntry[] => [
    {
      id: "pin",
      icon: project.pinned ? PushPinSlashIcon : PushPinIcon,
      label: t(project.pinned ? "work.project.unpin" : "work.project.pin"),
      onSelect: () => void setPin(project, !project.pinned),
    },
    {
      id: "rename",
      icon: PencilSimpleIcon,
      label: t("work.project.rename"),
      onSelect: () => setStep({ kind: "rename", project }),
    },
    {
      id: "delete",
      icon: TrashIcon,
      label: t("work.project.delete"),
      danger: true,
      onSelect: () => setStep({ kind: "delete", project }),
    },
  ];

  const sheets =
    step?.kind === "rename" ? (
      <Sheet title={t("phoneScreens.projects.rename")} onClose={close}>
        {(done) => (
          <NameForm
            label={t("work.project.nameLabel")}
            initial={step.project.name}
            maxLength={projectNameLimit}
            submit={t("common.save")}
            failed={t("chat.archiveFailed")}
            onDone={done}
            onSave={async (name) => {
              await projectApi.update(step.project.id, { name });
              refresh();
            }}
          />
        )}
      </Sheet>
    ) : step?.kind === "delete" ? (
      <Sheet title={t("work.project.delete")} onClose={close}>
        {(done) => (
          <>
            <p className="ph-page-note">{t("work.project.deleteConfirm", { name: step.project.name })}</p>
            <DeleteChoice
              onDone={done}
              onDelete={async () => {
                await projectApi.remove(step.project.id);
                if (onDeleted) {
                  flushSync(close);
                  onDeleted();
                }
                refresh();
              }}
            />
          </>
        )}
      </Sheet>
    ) : null;

  return { entries, sheets };
}
