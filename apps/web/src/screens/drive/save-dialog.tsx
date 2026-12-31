import {
  AppWindowIcon,
  ChatCircleIcon,
  CheckIcon,
  FileIcon,
  HardDrivesIcon,
  LockSimpleIcon,
  UserPlusIcon,
  UsersIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import type { DriveItem, DriveSaveSource } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, driveKeys, useDriveItem, useDriveLink, useDriveLinks, useDriveStatus } from "./api.ts";
import { DriveDialog } from "./drive-dialogs.tsx";
import { FolderPicker, type FolderDestination } from "./folder-picker.tsx";
import { DriveShareDialog } from "./share-dialog.tsx";
import { driveHomePath } from "../files/places.ts";

export type SaveTarget = {
  kind: DriveSaveSource;
  id: string;
  title: string;
  messages?: number;
  attachments?: string[];
};

const movesTitle: Record<DriveSaveSource, MessageKey> = {
  conversation: "drive.save.chatMoves",
  artifact: "drive.save.artifactMoves",
  file: "drive.save.fileMoves",
};

export const movesHelp: Record<DriveSaveSource, MessageKey> = {
  conversation: "drive.save.chatMovesHelp",
  artifact: "drive.save.artifactMovesHelp",
  file: "drive.save.fileMovesHelp",
};

export function saveFailure(code: string): MessageKey {
  if (code === "not_saveable") return "drive.save.notSaveable";
  if (code === "too_large") return "drive.save.tooLarge";
  return "drive.save.failed";
}

export function DriveSaveDialog({
  open,
  target,
  onClose,
  onSaved,
}: {
  open: boolean;
  target: SaveTarget;
  onClose: () => void;
  onSaved?: (item: DriveItem) => void;
}) {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const cancel = useRef<HTMLButtonElement>(null);
  const [destination, setDestination] = useState<FolderDestination>({
    id: null,
    title: t("files.title"),
    folder: null,
  });
  const [withFiles, setWithFiles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const attachments = target.attachments ?? [];
  const isChat = target.kind === "conversation";

  const save = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const saved = await driveApi.save({
        kind: target.kind,
        id: target.id,
        parentId: destination.id,
        includeAttachments: withFiles,
      });
      void client.invalidateQueries({ queryKey: driveKeys.all });
      onClose();
      onSaved?.(saved.item);
    } catch (error) {
      setFailure(error instanceof ApiError ? error.code : "invalid");
      setBusy(false);
    }
  };

  return (
    <DriveDialog open={open} onClose={onClose} title={t("drive.save.title")} initialFocus={cancel}>
      <div className="drive-save-body">
        <div className="drive-save-card">
          <span className={`drive-kind ${target.kind}`} aria-hidden="true">
            {isChat ? (
              <ChatCircleIcon size={16} />
            ) : target.kind === "file" ? (
              <FileIcon size={16} />
            ) : (
              <AppWindowIcon size={16} />
            )}
          </span>
          <span>
            <span className="drive-save-title">{target.title}</span>
            <span className="sub2 num">
              {isChat
                ? [
                    t("drive.kind.conversation"),
                    plural("drive.save.messages", target.messages ?? 0),
                    attachments.length > 0 ? plural("drive.save.files", attachments.length) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : t(target.kind === "file" ? "drive.kind.file" : "drive.kind.artifact")}
            </span>
          </span>
        </div>

        <div className="lbl drive-save-label">{t("drive.save.folder")}</div>
        <FolderPicker chosen={destination} onChoose={setDestination} />
        <p className="sub2 drive-save-access">
          <UsersIcon size={15} aria-hidden="true" />
          <span>
            {destination.id === null
              ? t("drive.save.accessMine")
              : t("drive.save.accessFolder", { folder: destination.title })}
            {isChat ? ` ${t("drive.save.readOnly")}` : ""}
          </span>
        </p>

        {isChat ? (
          <>
            <div className="lbl drive-save-label">{t("drive.save.whatGoesIn")}</div>
            <div className="drive-save-fact">
              <CheckIcon size={15} aria-hidden="true" />
              <span>{t("drive.save.messagesAndAnswers")}</span>
            </div>
            {attachments.length > 0 ? (
              <label className="drive-save-option">
                <input
                  type="checkbox"
                  className="drive-check"
                  checked={withFiles}
                  onChange={(event) => setWithFiles(event.target.checked)}
                />
                <span>
                  {t("drive.save.attachedFiles")}
                  <span className="muted drive-save-files" title={attachments.join(", ")}>
                    {attachments.join(", ")}
                  </span>
                </span>
              </label>
            ) : null}
            <div className="drive-save-fact">
              <LockSimpleIcon size={15} aria-hidden="true" />
              <span>
                {t("drive.save.toolDetails")}
                <span className="sub2 drive-save-help">{t("drive.save.toolDetailsHelp")}</span>
              </span>
            </div>
          </>
        ) : null}

        <div className="drive-save-moves">
          <HardDrivesIcon size={17} aria-hidden="true" />
          <span>
            <span className="drive-save-moves-title">{t(movesTitle[target.kind])}</span>
            <span className="sub2">{t(movesHelp[target.kind])}</span>
          </span>
        </div>

        {failure ? (
          <p className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t(saveFailure(failure))}
          </p>
        ) : null}
      </div>
      <div className="dialog-actions">
        <span className="sp" />
        <button ref={cancel} type="button" className="btn g" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button type="button" className="btn p" disabled={busy} onClick={() => void save()}>
          <HardDrivesIcon size={15} />
          {t("drive.save.moveTo", { folder: destination.title })}
        </button>
      </div>
    </DriveDialog>
  );
}

export function useSaveToDrive(target: SaveTarget) {
  const status = useDriveStatus();
  const ready = status.data?.state === "ready";
  const link = useDriveLink(target.kind, target.id, ready);
  const savedItem = useDriveItem(link.data?.itemId);
  const [session, setSession] = useState({ open: false, count: 0 });
  const parentId = savedItem.data?.parentId;
  return {
    available: ready && !link.isLoading,
    saved: Boolean(link.data),
    failed: link.data ? link.data.syncError !== null : false,
    folderHref: link.data ? (parentId ? `/drive/f/${parentId}` : driveHomePath) : null,
    start: () => setSession((current) => ({ open: true, count: current.count + 1 })),
    dialog: (
      <DriveSaveDialog
        key={session.count}
        open={session.open}
        target={target}
        onClose={() => setSession((current) => ({ ...current, open: false }))}
      />
    ),
  };
}

export function useDriveSavedTargets(): Set<string> {
  const status = useDriveStatus();
  const links = useDriveLinks(status.data?.state === "ready");
  return useMemo(() => new Set((links.data ?? []).map((link) => `${link.kind}:${link.localId}`)), [links.data]);
}

export function ShareChatButton({ target }: { target: SaveTarget }) {
  const { t } = useI18n();
  const status = useDriveStatus();
  const ready = status.data?.state === "ready";
  const link = useDriveLink("conversation", target.id, ready);
  const savedItem = useDriveItem(link.data?.itemId);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState<DriveItem | null>(null);
  if (!ready) return null;

  const settled = ready && !link.isLoading && (!link.data?.itemId || Boolean(savedItem.data) || savedItem.isError);
  const failed = Boolean(link.data?.syncError);
  const label = t(failed ? "drive.save.syncFailed" : "drive.share.button");
  const share = () => {
    if (savedItem.data) setSharing(savedItem.data);
    else setSaving(true);
  };

  return (
    <>
      <button
        type="button"
        className={`btn sm${failed ? " drive-saved failed" : ""}`}
        aria-label={label}
        title={label}
        disabled={!settled}
        onClick={share}
      >
        {failed ? <WarningCircleIcon size={15} /> : <UserPlusIcon size={15} weight="bold" />}
        <span className="top-label">{t("drive.share.button")}</span>
      </button>
      {saving ? (
        <DriveSaveDialog open target={target} onClose={() => setSaving(false)} onSaved={(item) => setSharing(item)} />
      ) : null}
      {sharing ? <DriveShareDialog open item={sharing} onClose={() => setSharing(null)} /> : null}
    </>
  );
}

export function ShareChatDialog({ target, onClose }: { target: SaveTarget; onClose: () => void }) {
  const link = useDriveLink("conversation", target.id, true);
  const savedItem = useDriveItem(link.data?.itemId);
  const [saving, setSaving] = useState(true);
  const [saved, setSaved] = useState<DriveItem | null>(null);
  const latest = useRef(onClose);
  latest.current = onClose;
  const item = saved ?? savedItem.data ?? null;
  const settled = !link.isLoading && (!link.data?.itemId || item !== null || savedItem.isError);
  useEffect(() => {
    if (!saving && !saved) latest.current();
  }, [saving, saved]);
  if (!settled) return null;
  if (item) return <DriveShareDialog open item={item} onClose={onClose} />;
  return <DriveSaveDialog open={saving} target={target} onClose={() => setSaving(false)} onSaved={setSaved} />;
}

export function SaveToDriveButton({ target }: { target: SaveTarget }) {
  const { t } = useI18n();
  const save = useSaveToDrive(target);
  if (!save.available) return null;

  if (save.saved && save.folderHref) {
    const label = t(save.failed ? "drive.save.syncFailed" : "drive.save.inDrive");
    return (
      <Link
        to={save.folderHref}
        className={`btn sm drive-saved${save.failed ? " failed" : ""}`}
        title={label}
        aria-label={label}
      >
        {save.failed ? <WarningCircleIcon size={15} /> : <HardDrivesIcon size={15} />}
        <span className="top-label">{t("drive.save.inDriveShort")}</span>
      </Link>
    );
  }

  return (
    <>
      <button
        className="btn sm"
        aria-label={t("drive.save.button")}
        title={t("drive.save.button")}
        onClick={save.start}
      >
        <HardDrivesIcon size={15} />
        <span className="top-label">{t("drive.save.button")}</span>
      </button>
      {save.dialog}
    </>
  );
}
