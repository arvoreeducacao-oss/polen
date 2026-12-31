import { XIcon } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { maxDriveTitleLength, type DrivePrincipalSummary } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, driveKeys, useDriveDirectory, useDriveStatus, useDriveTeamFolders } from "./api.ts";
import { DriveDialog } from "./drive-dialogs.tsx";
import { PrincipalAvatar } from "./share-dialog.tsx";
import { useDebounced } from "./sharing.ts";

export function teamFolderFailure(error: unknown): MessageKey {
  const code = error instanceof ApiError ? error.code : "unknown";
  if (code === "forbidden") return "drive.team.forbidden";
  if (code === "unknown_principal") return "drive.team.groupGone";
  return "drive.team.failed";
}

function GroupPicker({
  inputId,
  group,
  onPick,
}: {
  inputId: string;
  group: DrivePrincipalSummary | null;
  onPick: (group: DrivePrincipalSummary | null) => void;
}) {
  const { t, plural } = useI18n();
  const listboxId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const search = useDebounced(query.trim(), 200);
  const results = useDriveDirectory(search, group === null);
  const groups = (results.data ?? []).filter((option) => option.principal.kind === "group");
  const showOptions = group === null && query.trim().length > 0;

  const pick = (option: DrivePrincipalSummary) => {
    onPick(option);
    setQuery("");
    setActive(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!showOptions) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => Math.min(current + 1, Math.max(groups.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = groups[active];
      if (option) pick(option);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.nativeEvent.stopPropagation();
      setQuery("");
    }
  };

  if (group) {
    return (
      <div className="field drive-share-field">
        <span className="drive-share-chip">
          {group.name}
          <button
            type="button"
            className="ib"
            aria-label={t("drive.share.unpick", { name: group.name })}
            onClick={() => onPick(null)}
          >
            <XIcon size={12} />
          </button>
        </span>
        <span className="sub2">{plural("drive.share.groupOf", group.members ?? 0)}</span>
      </div>
    );
  }

  return (
    <div className="drive-share-add">
      <div className="field drive-share-field">
        <input
          id={inputId}
          role="combobox"
          aria-expanded={showOptions}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={showOptions && groups[active] ? `${listboxId}-${active}` : undefined}
          placeholder={t("drive.team.groupPlaceholder")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      {showOptions ? (
        <ul id={listboxId} role="listbox" className="drive-share-options">
          {results.isLoading || search !== query.trim() ? (
            <li className="drive-share-hint sub2">{t("drive.share.searching")}</li>
          ) : groups.length === 0 ? (
            <li className="drive-share-hint sub2">{t("drive.team.noGroup", { query: query.trim() })}</li>
          ) : (
            groups.map((option, index) => (
              <li
                key={option.principal.id}
                id={`${listboxId}-${index}`}
                role="option"
                aria-selected={index === active}
                className={`drive-share-option${index === active ? " active" : ""}`}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(option)}
              >
                <PrincipalAvatar summary={option} />
                <span className="drive-share-who">
                  <span className="drive-share-name">{option.name}</span>
                  <span className="sub2">{plural("drive.share.groupOf", option.members ?? 0)}</span>
                </span>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

function NewTeamFolderDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const nameInput = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const groupId = useId();
  const helpId = useId();
  const [name, setName] = useState("");
  const [group, setGroup] = useState<DrivePrincipalSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const trimmed = name.trim();

  const submit = async () => {
    if (!trimmed || !group || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const created = await driveApi.createTeamFolder(trimmed, group.principal.id);
      void client.invalidateQueries({ queryKey: driveKeys.teamFolders });
      onClose();
      void navigate(`/drive/f/${created.id}`);
    } catch (error) {
      setFailure(teamFolderFailure(error));
      setBusy(false);
    }
  };

  return (
    <DriveDialog
      open={open}
      onClose={onClose}
      title={t("drive.team.new")}
      describedBy={helpId}
      initialFocus={nameInput}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="lbl" htmlFor={nameId}>
          {t("drive.name")}
        </label>
        <div className="field">
          <input
            ref={nameInput}
            id={nameId}
            maxLength={maxDriveTitleLength}
            value={name}
            placeholder={t("drive.team.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <label className="lbl drive-team-group-label" htmlFor={groupId}>
          {t("drive.team.group")}
        </label>
        <GroupPicker inputId={groupId} group={group} onPick={setGroup} />
        <p className="help" id={helpId}>
          {t("drive.team.groupHelp")}
        </p>
        {failure ? (
          <p className="help err" role="alert">
            {t(failure)}
          </p>
        ) : null}
        <div className="dialog-actions">
          <span className="sp" />
          <button type="button" className="btn g" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!trimmed || !group || busy}>
            {t("drive.create")}
          </button>
        </div>
      </form>
    </DriveDialog>
  );
}

export function useNewTeamFolder() {
  const [dialog, setDialog] = useState({ open: false, session: 0 });
  const start = () => setDialog((current) => ({ open: true, session: current.session + 1 }));
  return {
    start,
    dialog: (
      <NewTeamFolderDialog
        key={dialog.session}
        open={dialog.open}
        onClose={() => setDialog((current) => ({ ...current, open: false }))}
      />
    ),
  };
}

export function useTeamFoldersState() {
  const status = useDriveStatus();
  const folders = useDriveTeamFolders(status.data?.state === "ready");
  return { folders, canCreate: folders.data?.canCreate ?? false };
}
