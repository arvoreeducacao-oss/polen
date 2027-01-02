import { XIcon } from "@phosphor-icons/react";
import { ArrowSquareOutIcon, UserPlusIcon } from "../../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { ArtifactAuthor, ArtifactSummary, ArtifactVersionInfo, DriveItem } from "@polen/shared";
import { useI18n } from "../../../lib/i18n.tsx";
import { useDriveItem, useDriveLink } from "../../drive/api.ts";
import { stateLabel, useArtifactEdit, type VersionNames } from "../../drive/edit-in-polen.tsx";
import { DriveSaveDialog } from "../../drive/save-dialog.tsx";
import { DriveShareDialog } from "../../drive/share-dialog.tsx";
import { kindLabelKey } from "../artifacts/kind.tsx";
import type { DraftStatus } from "../editable/use-editable-draft.ts";
import { usePanelPlace, type PanelHeadProps } from "./panel-place.ts";
import { VersionPicker } from "./version-picker.tsx";

export function PanelHead(props: PanelHeadProps) {
  const place = usePanelPlace();
  if (place) return <place.Head {...props} />;
  const { tile, title, sub, status, actions, closeLabel, onClose } = props;
  return (
    <div className="panel-head">
      {tile}
      <div className="panel-id">
        <div className="panel-title" title={title}>
          {title}
        </div>
        {sub ? <div className="panel-sub">{sub}</div> : null}
      </div>
      <span className="sp" />
      <div className="panel-actions">
        {status}
        {actions}
      </div>
      <button className="ib panel-close" aria-label={closeLabel} title={closeLabel} onClick={onClose}>
        <XIcon size={16} weight="bold" />
      </button>
    </div>
  );
}

export function MadeByChip({ ai }: { ai: boolean }) {
  const { t } = useI18n();
  if (!ai) return null;
  return (
    <span className="made">
      <i className="made-dot" aria-hidden="true" />
      {t("work.panel.madeBy")}
    </span>
  );
}

function savedPhrase(createdAt: string | null, t: ReturnType<typeof useI18n>["t"]): string | null {
  if (!createdAt) return null;
  const minutes = Math.floor((Date.now() - new Date(createdAt).getTime()) / 60_000);
  if (minutes < 1) return t("work.panel.savedNow");
  if (minutes < 60) return t("work.panel.savedMinutes", { count: minutes });
  return null;
}

function ArtifactStateText({
  artifact,
  createdAt,
  draftStatus,
  writingVersion,
}: {
  artifact: ArtifactSummary;
  createdAt: string | null;
  draftStatus: DraftStatus;
  writingVersion: number | null;
}) {
  const { t } = useI18n();
  const { edit } = useArtifactEdit(artifact);
  if (writingVersion !== null) {
    return <span role="status">{t("work.panel.writingVersion", { version: writingVersion })}</span>;
  }
  if (draftStatus === "saving") return <span role="status">{t("work.editable.saving")}</span>;
  if (draftStatus === "failed") {
    return (
      <span className="panel-bad" role="alert">
        {t("work.editable.failed")}
      </span>
    );
  }
  if (edit.data && edit.data.state !== "saved") {
    return (
      <span className={`drive-edit-state ${edit.data.state}`} role="status">
        {t(stateLabel[edit.data.state], { number: edit.data.driveVersion })}
      </span>
    );
  }
  const phrase = savedPhrase(createdAt, t);
  return phrase ? <span>{phrase}</span> : null;
}

export function ArtifactSub({
  artifact,
  author,
  version,
  createdAt,
  versions,
  names,
  onPick,
  openVersions = false,
  onVersionsOpened,
  draftStatus = "idle",
  writingVersion = null,
}: {
  artifact: ArtifactSummary;
  author: ArtifactAuthor | null | undefined;
  version: number;
  createdAt: string | null;
  versions: ArtifactVersionInfo[];
  names: VersionNames | null;
  onPick: (version: number) => void;
  openVersions?: boolean;
  onVersionsOpened?: () => void;
  draftStatus?: DraftStatus;
  writingVersion?: number | null;
}) {
  const { t } = useI18n();
  const place = usePanelPlace();
  return (
    <>
      <MadeByChip ai={author?.type === "ai"} />
      {place ? (
        <span>{t(kindLabelKey[artifact.kind])}</span>
      ) : writingVersion === null ? (
        <VersionPicker
          inline
          current={version}
          versions={versions}
          names={names}
          onPick={onPick}
          openRequested={openVersions}
          {...(onVersionsOpened ? { onOpened: onVersionsOpened } : {})}
        />
      ) : null}
      <ArtifactStateText
        artifact={artifact}
        createdAt={createdAt}
        draftStatus={draftStatus}
        writingVersion={writingVersion}
      />
    </>
  );
}

export function useFileShare(artifact: ArtifactSummary): {
  ready: boolean;
  settled: boolean;
  openTo: string;
  item: DriveItem | null;
  share: () => void;
  dialogs: ReactNode;
} {
  const { ready, edit } = useArtifactEdit(artifact);
  const link = useDriveLink("artifact", artifact.id, ready);
  const itemId = edit.data?.itemId ?? link.data?.itemId;
  const item = useDriveItem(itemId);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState<DriveItem | null>(null);
  return {
    ready,
    settled: ready && !edit.isLoading && !link.isLoading && (!itemId || Boolean(item.data) || item.isError),
    openTo: edit.data ? `/drive/i/${edit.data.itemId}` : `/files/${artifact.id}`,
    item: item.data ?? null,
    share: () => {
      if (item.data) setSharing(item.data);
      else setSaving(true);
    },
    dialogs: (
      <>
        {saving ? (
          <DriveSaveDialog
            open
            target={{ kind: "artifact", id: artifact.id, title: artifact.title }}
            onClose={() => setSaving(false)}
            onSaved={setSharing}
          />
        ) : null}
        {sharing ? <DriveShareDialog open item={sharing} onClose={() => setSharing(null)} /> : null}
      </>
    ),
  };
}

export function ArtifactFileActions({ artifact, sharable = true }: { artifact: ArtifactSummary; sharable?: boolean }) {
  const { t } = useI18n();
  const { ready, settled, openTo, share, dialogs } = useFileShare(artifact);
  return (
    <>
      <Link
        className="btn sm panel-main"
        to={openTo}
        aria-label={t("work.panel.openInFiles")}
        title={t("work.panel.openInFiles")}
      >
        <ArrowSquareOutIcon size={15} weight="bold" />
        <span className="label-wide">{t("work.panel.openInFiles")}</span>
      </Link>
      {sharable && ready ? (
        <button
          className="btn sm panel-main"
          disabled={!settled}
          aria-label={t("drive.share.button")}
          title={t("drive.share.button")}
          onClick={share}
        >
          <UserPlusIcon size={15} weight="bold" />
          <span className="label-wide">{t("drive.share.button")}</span>
        </button>
      ) : null}
      {dialogs}
    </>
  );
}

export function ItemFileActions({ itemId, openLabel }: { itemId: string; openLabel: string }) {
  const { t } = useI18n();
  const item = useDriveItem(itemId);
  const [sharing, setSharing] = useState<DriveItem | null>(null);
  return (
    <>
      <Link className="btn sm panel-main" to={`/drive/i/${itemId}`} aria-label={openLabel} title={openLabel}>
        <ArrowSquareOutIcon size={15} weight="bold" />
        <span className="label-wide">{openLabel}</span>
      </Link>
      <button
        className="btn sm panel-main"
        disabled={!item.data}
        aria-label={t("drive.share.button")}
        title={t("drive.share.button")}
        onClick={() => item.data && setSharing(item.data)}
      >
        <UserPlusIcon size={15} weight="bold" />
        <span className="label-wide">{t("drive.share.button")}</span>
      </button>
      {sharing ? <DriveShareDialog open item={sharing} onClose={() => setSharing(null)} /> : null}
    </>
  );
}
