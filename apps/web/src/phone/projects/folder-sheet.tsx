import { ArrowsLeftRightIcon, FolderSimpleMinusIcon, GitBranchIcon, LinkBreakIcon } from "@phosphor-icons/react";
import { useState } from "react";
import type { ProjectFolder } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { useProjectFolderChange } from "../../screens/code/project-folder.tsx";
import { AddFolderDialog } from "../add-folder-dialog.tsx";
import { FolderPage } from "../composer/add-pages.tsx";
import { FolderIcon } from "../../components/icons.tsx";
import { PageFailure } from "../page-parts.tsx";
import { OpenRow, SwitchRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";

function LinkedFolder({
  folder,
  busy,
  onToggle,
  onChange,
  onUnlink,
}: {
  folder: ProjectFolder;
  busy: boolean;
  onToggle: () => void;
  onChange: () => void;
  onUnlink: () => void;
}) {
  const { t } = useI18n();
  const Shape = folder.missing ? FolderSimpleMinusIcon : folder.isGit ? GitBranchIcon : FolderIcon;
  const where = folder.branch ? `${folder.path} · ${folder.branch}` : folder.path;
  return (
    <div className="ph-sheet-rows">
      <div className="ph-item ph-item-slim">
        <Shape size={22} weight="bold" className="ph-item-icon" aria-hidden="true" />
        <span className="ph-grow">
          <span className="ph-item-title ph-cut">{folder.name}</span>
          <span className="ph-item-line ph-project-where">
            {folder.missing ? t("code.project.missing", { path: folder.path }) : where}
          </span>
        </span>
      </div>
      <SwitchRow
        label={t("phoneScreens.projects.startsHere")}
        line={t("code.project.startsChatsHelp")}
        on={folder.startsChats}
        disabled={busy}
        onChange={onToggle}
      />
      <OpenRow icon={ArrowsLeftRightIcon} label={t("phoneScreens.projects.changeFolder")} onOpen={onChange} />
      <OpenRow
        icon={LinkBreakIcon}
        label={t("phoneScreens.projects.unlinkFolder")}
        acts
        danger
        disabled={busy}
        onOpen={onUnlink}
      />
    </div>
  );
}

export function FolderSheet({
  projectId,
  place,
  onClose,
}: {
  projectId: string;
  place: "this_computer" | "cloud";
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { folder, busy, error, link, toggle, unlink } = useProjectFolderChange(projectId);
  const [choosing, setChoosing] = useState(false);
  const [adding, setAdding] = useState(false);
  const linked = folder.data ?? null;
  const picking = choosing || (linked === null && folder.isSuccess);
  const felt = async (change: Promise<boolean>, kind: "done" | "pick") => {
    const worked = await change;
    if (!worked) feel("wrong");
    else if (kind === "done") feel("done");
    return worked;
  };
  const linkTo = async (path: string) => {
    if (await felt(link(path), "done")) setChoosing(false);
  };
  return (
    <>
      <Sheet title={t(choosing ? "phoneScreens.projects.changeFolder" : "code.project.folder")} onClose={onClose}>
        {folder.isLoading ? (
          <PhoneListSkeleton label={t("common.loading")} count={3} />
        ) : folder.isError ? (
          <PageFailure text={t("code.project.failed")} onRetry={() => void folder.refetch()} />
        ) : picking ? (
          <>
            {linked ? null : <p className="ph-page-note">{t("code.project.emptyHelp")}</p>}
            <FolderPage
              place={place}
              withMacs={false}
              onPick={({ path }) => void linkTo(path)}
              onAdd={() => setAdding(true)}
            />
          </>
        ) : linked ? (
          <LinkedFolder
            folder={linked}
            busy={busy}
            onToggle={() => void felt(toggle(!linked.startsChats), "pick")}
            onChange={() => setChoosing(true)}
            onUnlink={() => void felt(unlink(), "done")}
          />
        ) : null}
        {error ? (
          <p className="ph-error" role="alert">
            {t(`code.error.${error}` as MessageKey)}
          </p>
        ) : null}
      </Sheet>
      {adding ? <AddFolderDialog onAdded={({ path }) => void linkTo(path)} onClose={() => setAdding(false)} /> : null}
    </>
  );
}
