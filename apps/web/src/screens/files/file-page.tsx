import {
  ArrowCounterClockwiseIcon,
  ArrowLeftIcon,
  CaretRightIcon,
  DownloadSimpleIcon,
  FolderSimpleDashedIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { ChatIcon } from "../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { isEditableArtifactKind, type ArtifactSummary, type LibraryFile } from "@polen/shared";
import { formatBytes } from "../../components/composer.tsx";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveLink, useDriveStatus } from "../drive/api.ts";
import { OriginBadge } from "../drive/file-bar.tsx";
import { SaveToDriveButton } from "../drive/save-dialog.tsx";
import { InstallAppButton, InstalledDetail } from "../apps/install-dialog.tsx";
import { artifactApi } from "../work/artifacts/api.ts";
import { ArtifactView, hasCodeTab, type ArtifactTab } from "../work/artifacts/artifact-panel.tsx";
import { EditableArtifactFile } from "../work/editable/editable-artifact.tsx";
import { useProject } from "../work/projects/api.ts";
import { useArtifactFile, useRestoreArtifact, useUploadedFile } from "./file-state.ts";
import { artifactCategory, artifactItem, fileCategory, fileItem, type LibraryItem } from "./library.ts";
import { CategoryIcon, categoryTypeLabel } from "./library-item.tsx";
import { MoveToProjectDialog } from "./move-dialog.tsx";
import "./files.css";

function FileShell({
  title,
  origin,
  actions,
  children,
}: {
  title: string;
  origin: "made" | "uploaded" | null;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <main className="main">
      <div className="top b file-top">
        <Link to="/files" className="ib" aria-label={t("common.back")} title={t("common.back")}>
          <ArrowLeftIcon size={18} weight="bold" />
        </Link>
        <nav className="file-crumbs" aria-label={t("files.title")}>
          <Link to="/files">{t("files.title")}</Link>
          <CaretRightIcon size={12} weight="bold" className="faint" aria-hidden="true" />
          <span className="t">{title}</span>
        </nav>
        {origin ? <OriginBadge origin={origin} /> : null}
        <span className="sp" />
        {actions}
      </div>
      {children}
    </main>
  );
}

function SharedDetail({ kind, id }: { kind: "artifact" | "file"; id: string }) {
  const { t } = useI18n();
  const status = useDriveStatus();
  const ready = status.data?.state === "ready";
  const link = useDriveLink(kind, id, ready);
  return <>{link.data ? t("drive.save.inDrive") : t("files.page.onlyYou")}</>;
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="file-detail">
      <span className="file-detail-label">{label}</span>
      <span className="file-detail-value">{children}</span>
    </div>
  );
}

function MoveToProjectButton({ item }: { item: LibraryItem }) {
  const { t } = useI18n();
  const [moving, setMoving] = useState({ open: false, session: 0 });
  return (
    <>
      <button
        type="button"
        className="btn sm"
        onClick={() => setMoving((current) => ({ open: true, session: current.session + 1 }))}
      >
        <FolderSimpleDashedIcon size={14} />
        {t("files.moveTo")}
      </button>
      {moving.session > 0 ? (
        <MoveToProjectDialog
          key={moving.session}
          item={item}
          open={moving.open}
          onClose={() => setMoving((current) => ({ ...current, open: false }))}
        />
      ) : null}
    </>
  );
}

function ProjectName({ projectId }: { projectId: string | null }) {
  const { t } = useI18n();
  const project = useProject(projectId);
  if (!projectId) return <>{t("files.page.noProject")}</>;
  return <Link to={`/projects/${projectId}`}>{project.data?.project.name ?? "…"}</Link>;
}

function Versions({
  artifact,
  versions,
  current,
  onPick,
}: {
  artifact: ArtifactSummary;
  versions: { version: number; createdAt: string }[];
  current: number;
  onPick: (version: number | null) => void;
}) {
  const { t, relativeTime } = useI18n();
  const { restoring, failed, restore } = useRestoreArtifact(artifact.id, () => onPick(null));
  return (
    <section className="file-section">
      <h2 className="h2 file-section-title">{t("files.page.versions")}</h2>
      <div className="file-versions">
        {versions.map((item) => {
          const selected = item.version === current;
          const latest = item.version === artifact.latestVersion;
          return (
            <div key={item.version} className={`file-version${selected ? " on" : ""}`}>
              <button
                type="button"
                className="file-version-pick"
                aria-pressed={selected}
                onClick={() => onPick(latest ? null : item.version)}
              >
                <span className={`tag${selected ? " plan" : ""}`}>
                  {t("work.artifact.versionShort", { version: item.version })}
                </span>
                <span className="file-version-text">
                  {latest ? t("files.page.latest") : t("files.page.earlier")}
                  <span>{relativeTime(item.createdAt)}</span>
                </span>
              </button>
              {latest ? null : (
                <button
                  type="button"
                  className="btn g sm file-version-restore"
                  disabled={restoring !== null}
                  onClick={() => void restore(item.version)}
                >
                  <ArrowCounterClockwiseIcon size={13} />
                  {t("files.page.restore")}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {failed ? (
        <p className="help err" role="alert">
          {t("files.page.restoreFailed")}
        </p>
      ) : null}
    </section>
  );
}

function ArtifactPage({ id }: { id: string }) {
  const { t, relativeTime } = useI18n();
  const { detail, artifact, versions, versionNumber, version, pick } = useArtifactFile(id);
  const [tab, setTab] = useState<ArtifactTab>("preview");

  if (detail.isLoading) {
    return (
      <FileShell title={t("files.title")} origin={null}>
        <Loading />
      </FileShell>
    );
  }
  if (detail.error instanceof ApiError && detail.error.status === 404) return <MissingFile />;
  if (detail.error || !artifact || !versionNumber) {
    return (
      <FileShell title={t("files.title")} origin={null}>
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      </FileShell>
    );
  }

  const category = artifactCategory(artifact.kind);
  const currentInfo = versions.find((item) => item.version === versionNumber);

  return (
    <FileShell
      title={artifact.title}
      origin="made"
      actions={
        <>
          {artifact.conversationId ? (
            <Link
              className="btn sm"
              to={`/c/${artifact.conversationId}?artifact=${artifact.id}&v=${versionNumber}`}
              title={t("files.page.keepEditing")}
              aria-label={t("files.page.keepEditing")}
            >
              <ChatIcon size={15} />
              <span className="top-label">{t("files.page.keepEditing")}</span>
            </Link>
          ) : null}
          <SaveToDriveButton target={{ kind: "artifact", id: artifact.id, title: artifact.title }} />
          <InstallAppButton artifact={artifact} />
        </>
      }
    >
      <div className="file-layout">
        <section className="file-main">
          <div className="file-bar">
            {hasCodeTab(artifact.kind) ? (
              <div className="seg" role="tablist">
                <button
                  role="tab"
                  aria-selected={tab === "preview"}
                  className={tab === "preview" ? "on" : ""}
                  onClick={() => setTab("preview")}
                >
                  {t("work.artifact.preview")}
                </button>
                <button
                  role="tab"
                  aria-selected={tab === "code"}
                  className={tab === "code" ? "on" : ""}
                  onClick={() => setTab("code")}
                >
                  {t("work.artifact.code")}
                </button>
              </div>
            ) : null}
            <span className="sp" />
            <span className="faint file-stamp">
              {t("work.artifact.versionShort", { version: versionNumber })}
              {currentInfo ? ` · ${relativeTime(currentInfo.createdAt)}` : ""}
            </span>
          </div>
          <div className={`card file-preview kind-${artifact.kind}`}>
            {version.isLoading ? (
              <Loading />
            ) : version.error || !version.data ? (
              <ErrorState error={version.error} onRetry={() => void version.refetch()} />
            ) : isEditableArtifactKind(artifact.kind) ? (
              <EditableArtifactFile
                key={`${artifact.id}:${version.data.version}`}
                artifact={artifact}
                version={version.data}
                onOpenLatest={() => pick(null)}
              />
            ) : (
              <ArtifactView artifact={artifact} version={version.data} tab={tab} onPreviewError={() => undefined} />
            )}
          </div>
        </section>
        <aside className="file-aside">
          <Versions artifact={artifact} versions={versions} current={versionNumber} onPick={pick} />
          <section className="file-section">
            <h2 className="h2 file-section-title">{t("files.page.details")}</h2>
            <DetailRow label={t("files.page.madeIn")}>
              {artifact.conversationId ? (
                <Link to={`/c/${artifact.conversationId}`} className="file-chat-link">
                  <ChatIcon size={13} />
                  {artifact.conversationTitle || t("chat.untitled")}
                </Link>
              ) : (
                t("files.noChat")
              )}
            </DetailRow>
            <DetailRow label={t("files.page.kind")}>{t(categoryTypeLabel[category])}</DetailRow>
            <DetailRow label={t("files.page.where")}>
              <ProjectName projectId={artifact.projectId} />
            </DetailRow>
            <DetailRow label={t("files.page.shared")}>
              <SharedDetail kind="artifact" id={artifact.id} />
            </DetailRow>
            <InstalledDetail artifact={artifact} />
          </section>
          <div className="file-actions">
            <MoveToProjectButton item={artifactItem(artifact)} />
            {artifact.kind === "video" ? null : (
              <a className="btn sm" href={artifactApi.downloadUrl(artifact.id, versionNumber)} download>
                <DownloadSimpleIcon size={14} />
                {t("files.download")}
              </a>
            )}
          </div>
        </aside>
      </div>
    </FileShell>
  );
}

function UploadPreview({ file }: { file: LibraryFile }) {
  const url = `/api/files/${file.id}`;
  if (file.kind === "image") {
    return (
      <div className="artifact-stage">
        <img className="artifact-image" src={url} alt={file.name} />
      </div>
    );
  }
  return (
    <div className="file-plain">
      <CategoryIcon category={fileCategory(file)} size={40} />
    </div>
  );
}

function UploadPage({ id }: { id: string }) {
  const { t, relativeTime } = useI18n();
  const { files, file } = useUploadedFile(id);

  if (files.isLoading) {
    return (
      <FileShell title={t("files.title")} origin={null}>
        <Loading />
      </FileShell>
    );
  }
  if (files.error) {
    return (
      <FileShell title={t("files.title")} origin={null}>
        <ErrorState error={files.error} onRetry={() => void files.refetch()} />
      </FileShell>
    );
  }
  if (!file) return <MissingFile />;

  const category = fileCategory(file);
  return (
    <FileShell
      title={file.name}
      origin={file.origin === "uploaded" ? "uploaded" : "made"}
      actions={<SaveToDriveButton target={{ kind: "file", id: file.id, title: file.name }} />}
    >
      <div className="file-layout">
        <section className="file-main">
          <div className="card file-preview">
            <UploadPreview file={file} />
          </div>
        </section>
        <aside className="file-aside">
          <section className="file-section">
            <h2 className="h2 file-section-title">{t("files.page.details")}</h2>
            <DetailRow label={t("files.page.madeIn")}>
              {file.conversation ? (
                <Link to={`/c/${file.conversation.id}`} className="file-chat-link">
                  <ChatIcon size={13} />
                  {file.conversation.title || t("chat.untitled")}
                </Link>
              ) : (
                t("files.noChat")
              )}
            </DetailRow>
            <DetailRow label={t("files.page.kind")}>
              {t(categoryTypeLabel[category])} · {formatBytes(file.size)}
            </DetailRow>
            <DetailRow label={t("files.page.added")}>
              {file.origin === "uploaded" ? t("files.uploaded") : t("files.origin.made")} ·{" "}
              {relativeTime(file.createdAt)}
            </DetailRow>
            <DetailRow label={t("files.page.shared")}>
              <SharedDetail kind="file" id={file.id} />
            </DetailRow>
          </section>
          <div className="file-actions">
            <a className="btn sm" href={`/api/files/${file.id}`} target="_blank" rel="noreferrer">
              {t("files.open")}
            </a>
            <MoveToProjectButton item={fileItem(file)} />
            <a className="btn sm" href={`/api/files/${file.id}`} download={file.name}>
              <DownloadSimpleIcon size={14} />
              {t("files.download")}
            </a>
          </div>
        </aside>
      </div>
    </FileShell>
  );
}

function MissingFile() {
  const { t } = useI18n();
  return (
    <FileShell title={t("files.title")} origin={null}>
      <EmptyState icon={<WarningCircleIcon size={26} />} title={t("files.page.missing")}>
        <Link className="btn sm" to="/files">
          {t("files.page.backToFiles")}
        </Link>
      </EmptyState>
    </FileShell>
  );
}

export function FilePage() {
  const { fileId } = useParams();
  if (!fileId) return <MissingFile />;
  return fileId.startsWith("art_") ? <ArtifactPage id={fileId} /> : <UploadPage id={fileId} />;
}
