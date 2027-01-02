import { HardDrivesIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import type { ArtifactSummary, DriveEditState, DriveItem } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, useDriveEdit, useDriveItem, useDriveStatus } from "./api.ts";
import { EditConflict } from "./edit-conflict.tsx";

export const stateLabel: Record<DriveEditState, MessageKey> = {
  saving: "drive.edit.saving",
  saved: "drive.edit.saved",
  conflict: "drive.edit.conflict",
  live: "drive.edit.live",
  failed: "drive.edit.saveFailed",
};

const openFailure = (code: string): MessageKey => {
  if (code === "not_editable" || code === "forbidden") return "drive.edit.notEditable";
  if (code === "too_large") return "drive.edit.tooLarge";
  return "drive.edit.openFailed";
};

export function useEditInPolen(item: DriveItem) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const start = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const { conversationId, artifactId } = await driveApi.openEdit(item.id);
      void client.invalidateQueries({ queryKey: ["conversations"] });
      navigate(`/c/${conversationId}?artifact=${encodeURIComponent(artifactId)}`);
    } catch (error) {
      setFailure(openFailure(error instanceof ApiError ? error.code : "unknown"));
      setBusy(false);
    }
  };
  return { start: () => void start(), busy, failure };
}

export type VersionNames = {
  short: (version: number) => string;
  long: (version: number) => string;
  footer: string;
};

export function useDriveVersionNames(artifact: ArtifactSummary | null): VersionNames | null {
  const { t } = useI18n();
  const status = useDriveStatus();
  const ready = status.data?.state === "ready";
  const edit = useDriveEdit(artifact?.id ?? "", artifact?.latestVersion ?? 0, ready && artifact !== null);
  const data = edit.data;
  if (!artifact || !data) return null;
  const driveNumber = new Map(data.versions.map((entry) => [entry.local, entry.drive]));
  const waiting = (version: number) => version === artifact.latestVersion && data.state === "saving";
  return {
    short: (version) => {
      const number = driveNumber.get(version);
      if (number) return t("work.artifact.versionShort", { version: number });
      return t(waiting(version) ? "drive.edit.versionSaving" : "drive.edit.versionLocal");
    },
    long: (version) => {
      const number = driveNumber.get(version);
      if (number) return t("work.artifact.version", { version: number });
      return t(waiting(version) ? "drive.edit.versionSaving" : "drive.edit.versionLocal");
    },
    footer: t("drive.edit.versionFooter"),
  };
}

export function namesInRoom(names: VersionNames | null, shown: number, liveName: string): VersionNames | null {
  if (!names) return null;
  return {
    ...names,
    short: (version) => (version === shown ? liveName : names.short(version)),
    long: (version) => (version === shown ? liveName : names.long(version)),
  };
}

export function useArtifactEdit(artifact: ArtifactSummary) {
  const status = useDriveStatus();
  const ready = status.data?.state === "ready";
  return { ready, edit: useDriveEdit(artifact.id, artifact.latestVersion, ready) };
}

export function DriveEditFrame({
  artifact,
  inRoom = false,
  children,
}: {
  artifact: ArtifactSummary;
  inRoom?: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const { edit } = useArtifactEdit(artifact);
  const item = useDriveItem(edit.data?.itemId);
  if (!edit.data) return children;
  if (inRoom) {
    if (edit.data.state !== "live" || !item.data) return children;
    return (
      <>
        <div className="notice info drive-edit-notice" role="note">
          <HardDrivesIcon size={17} aria-hidden="true" />
          <span>
            {t("drive.edit.copyPendingNotice")}{" "}
            <Link to={`/drive/i/${encodeURIComponent(item.data.id)}`}>{t("drive.edit.openLive")}</Link>
          </span>
        </div>
        {children}
      </>
    );
  }
  if (edit.data.state === "conflict") return <EditConflict artifact={artifact} edit={edit.data} mine={children} />;
  if (edit.data.state === "live" && item.data) {
    return (
      <>
        <div className="notice info drive-edit-notice" role="note">
          <HardDrivesIcon size={17} aria-hidden="true" />
          <span>
            <span className="nt">{item.data.title}</span> {t("drive.edit.liveNotice")}{" "}
            <Link to={`/drive/i/${encodeURIComponent(item.data.id)}`}>{t("drive.edit.openLive")}</Link>
          </span>
        </div>
        {children}
      </>
    );
  }
  if (!item.data || item.data.access.owner) return children;
  return (
    <>
      <div className="notice info drive-edit-notice" role="note">
        <HardDrivesIcon size={17} aria-hidden="true" />
        <span>
          <span className="nt">{item.data.title}</span> {t("drive.edit.notice", { number: edit.data.driveVersion })}
        </span>
      </div>
      {children}
    </>
  );
}
