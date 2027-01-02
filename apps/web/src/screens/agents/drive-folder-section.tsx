import { CircleNotchIcon } from "@phosphor-icons/react";
import { FolderUserIcon } from "../../components/icons.tsx";
import { useId, useState } from "react";
import { Link } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { Dialog, RowMenu } from "../company/ui.tsx";
import { useDriveItem } from "../drive/api.ts";
import { useTeamFoldersState } from "../drive/team-folders.tsx";
import { useAgentDriveFolder } from "./api.ts";
import type { AgentView } from "./model.ts";
import { SaveFailed, SectionHead } from "./parts.tsx";

function ChooseFolderDialog({ agent, onClose }: { agent: AgentView; onClose: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const { folders } = useTeamFoldersState();
  const choose = useAgentDriveFolder(agent.id);
  const available = folders.data?.items ?? [];
  const [picked, setPicked] = useState<string | null>(agent.driveFolderId ?? null);
  const chosen = available.find((folder) => folder.id === picked) ?? null;
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {t("agents.driveFolder.chooseTitle", { name: agent.name })}
      </h2>
      <p className="sub2 co-dialog-sub">{t("agents.driveFolder.chooseHelp")}</p>
      {folders.isLoading ? (
        <span className="skeleton" style={{ width: 260, height: 44 }} role="status" aria-label={t("common.loading")} />
      ) : folders.error ? (
        <p className="help err" role="alert">
          {t("common.somethingWrong")}{" "}
          <button className="btn sm" onClick={() => void folders.refetch()}>
            {t("common.retry")}
          </button>
        </p>
      ) : available.length === 0 ? (
        <p className="faint co-small">{t("agents.driveFolder.chooseEmpty")}</p>
      ) : (
        <div className="ag-pick-list" role="radiogroup" aria-labelledby={titleId}>
          {available.map((folder) => (
            <label key={folder.id} className={`ag-pick${picked === folder.id ? " on" : ""}`}>
              <input
                type="radio"
                name="agent-drive-folder"
                checked={picked === folder.id}
                onChange={() => setPicked(folder.id)}
              />
              <span className="ag-logo">
                <FolderUserIcon size={15} weight="fill" />
              </span>
              <span className="co-two ag-grow">
                {folder.title}
                {folder.teamName ? <span>{folder.teamName}</span> : null}
              </span>
            </label>
          ))}
        </div>
      )}
      {choose.isError ? <SaveFailed text={t("prefs.saveFailed")} /> : null}
      <div className="dialog-actions">
        <span className="sp" />
        <button className="btn" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          className="btn p"
          disabled={!chosen || choose.isPending}
          onClick={() => chosen && choose.mutate(chosen.id, { onSuccess: onClose })}
        >
          {choose.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("agents.driveFolder.chooseConfirm")}
        </button>
      </div>
    </Dialog>
  );
}

function ChosenFolder({ agent, folderId, canEdit }: { agent: AgentView; folderId: string; canEdit: boolean }) {
  const { t } = useI18n();
  const folder = useDriveItem(folderId);
  const remove = useAgentDriveFolder(agent.id);
  const title = folder.data?.title ?? null;
  return (
    <div className="ag-line">
      <span className="ag-line-icon" aria-hidden="true">
        <FolderUserIcon size={16} weight="fill" />
      </span>
      <span className="ag-line-text">
        {folder.isLoading ? (
          <span
            className="skeleton"
            style={{ width: 160, height: 14 }}
            role="status"
            aria-label={t("common.loading")}
          />
        ) : title ? (
          <Link className="ag-line-title" to={`/drive/f/${folderId}`}>
            {title}
          </Link>
        ) : (
          <span className="ag-line-title">{t("agents.driveFolder.hidden")}</span>
        )}
        <span className="ag-line-sub">{t("agents.driveFolder.reads")}</span>
        {remove.isError ? <SaveFailed text={t("prefs.saveFailed")} /> : null}
      </span>
      {canEdit ? (
        <RowMenu
          label={t("agents.driveFolder.menu", { name: title ?? t("agents.driveFolder.hidden") })}
          busy={remove.isPending}
          actions={[
            {
              label: t("agents.driveFolder.remove"),
              confirm: t("agents.driveFolder.removeConfirm"),
              danger: true,
              onSelect: () => remove.mutate(null),
            },
          ]}
        />
      ) : null}
    </div>
  );
}

export function DriveFolderSection({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t } = useI18n();
  const [choosing, setChoosing] = useState(false);
  const folderId = agent.driveFolderId ?? null;
  return (
    <section className="ag-sec" data-section="drive-folder" aria-labelledby="ag-sec-drive-folder">
      <SectionHead
        id="ag-sec-drive-folder"
        title={t("agents.section.driveFolder")}
        actions={
          canEdit ? (
            <button className="btn sm" onClick={() => setChoosing(true)}>
              {t(folderId ? "agents.driveFolder.change" : "agents.driveFolder.choose")}
            </button>
          ) : null
        }
      />
      <div className="card ag-lines">
        {folderId ? (
          <ChosenFolder agent={agent} folderId={folderId} canEdit={canEdit} />
        ) : (
          <div className="ag-pad">
            <div className="ag-line-title">{t("agents.driveFolder.empty")}</div>
            <p className="faint co-small ag-empty-help">{t("agents.driveFolder.emptyHelp")}</p>
          </div>
        )}
      </div>
      {choosing ? <ChooseFolderDialog agent={agent} onClose={() => setChoosing(false)} /> : null}
    </section>
  );
}
