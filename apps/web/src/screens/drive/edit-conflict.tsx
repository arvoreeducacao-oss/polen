import { WarningCircleIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import type { ArtifactSummary, DriveEdit, DriveEditChoice } from "@polen/shared";
import { ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { initials } from "../company/format.ts";
import { artifactKeys } from "../work/artifacts/api.ts";
import { driveApi, driveKeys, useDriveItem, useDriveStatus, useDriveVersion, useDriveVersions } from "./api.ts";
import { ArtifactView } from "./artifact-preview.tsx";

function TheirPreview({ itemId, number }: { itemId: string; number: number }) {
  const item = useDriveItem(itemId);
  const version = useDriveVersion(itemId, number);
  if (item.isLoading || version.isLoading) return <Loading />;
  const manifest = version.data?.manifest;
  if (!item.data || manifest?.kind !== "artifact") {
    return (
      <ErrorState
        error={item.error ?? version.error}
        onRetry={() => {
          void item.refetch();
          void version.refetch();
        }}
      />
    );
  }
  return <ArtifactView item={item.data} version={number} manifest={manifest} tab="preview" showChanges={false} />;
}

export function EditConflict({
  artifact,
  edit,
  mine,
}: {
  artifact: ArtifactSummary;
  edit: DriveEdit;
  mine: ReactNode;
}) {
  const { t, relativeTime } = useI18n();
  const client = useQueryClient();
  const status = useDriveStatus();
  const item = useDriveItem(edit.itemId);
  const latest = item.data?.currentVersion ?? edit.driveVersion;
  const versions = useDriveVersions(edit.itemId, latest);
  const [busy, setBusy] = useState<DriveEditChoice | null>(null);
  const [failed, setFailed] = useState(false);
  const theirs = versions.data?.find((version) => version.number === latest) ?? null;
  const author = theirs?.author ? (theirs.author.name ?? theirs.author.email) : t("drive.owner.someone");
  const me = status.data?.state === "ready" ? status.data.person : null;

  const choose = async (choice: DriveEditChoice) => {
    setBusy(choice);
    setFailed(false);
    try {
      await driveApi.resolveEdit(artifact.id, choice);
      await Promise.all([
        client.invalidateQueries({ queryKey: driveKeys.edit(artifact.id) }),
        client.invalidateQueries({ queryKey: driveKeys.item(edit.itemId) }),
        client.invalidateQueries({ queryKey: artifactKeys.detail(artifact.id) }),
      ]);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="drive-conflict">
      <div className="notice drive-conflict-notice" role="alert">
        <WarningCircleIcon size={17} aria-hidden="true" />
        <span>
          <span className="nt">{t("drive.edit.conflictTitle", { name: author, number: latest })}</span>{" "}
          {t("drive.edit.conflictBody", { base: edit.driveVersion, next: latest + 1 })}
        </span>
      </div>
      {failed ? (
        <p className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("drive.edit.resolveFailed")}
        </p>
      ) : null}
      <div className="drive-conflict-pair">
        <section className="drive-conflict-side" aria-label={t("drive.edit.theirs", { number: latest })}>
          <div className="drive-conflict-head">
            <span className="av" aria-hidden="true">
              {initials(author)}
            </span>
            <span className="drive-conflict-who">
              <b>{t("drive.edit.theirs", { number: latest })}</b>
              <span className="sub2">
                {author}
                {theirs ? ` · ${relativeTime(theirs.createdAt)}` : ""}
              </span>
            </span>
          </div>
          <div className="drive-conflict-preview">
            <TheirPreview itemId={edit.itemId} number={latest} />
          </div>
          <button type="button" className="btn" disabled={busy !== null} onClick={() => void choose("keep_drive")}>
            {t("drive.edit.keepDrive", { number: latest })}
          </button>
        </section>
        <section className="drive-conflict-side mine" aria-label={t("drive.edit.mine", { number: edit.driveVersion })}>
          <div className="drive-conflict-head">
            <span className="av" aria-hidden="true">
              {me ? initials(me.name ?? me.email) : "?"}
            </span>
            <span className="drive-conflict-who">
              <b>{t("drive.edit.mine", { number: edit.driveVersion })}</b>
              <span className="sub2">{t("drive.edit.onlyHere")}</span>
            </span>
          </div>
          <div className="drive-conflict-preview">{mine}</div>
          <button type="button" className="btn p" disabled={busy !== null} onClick={() => void choose("save_mine")}>
            {t("drive.edit.saveMine", { number: latest + 1 })}
          </button>
        </section>
      </div>
    </div>
  );
}
