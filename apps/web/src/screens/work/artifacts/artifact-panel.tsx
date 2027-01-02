import { CheckIcon, CircleNotchIcon } from "@phosphor-icons/react";
import {
  CopyIcon,
  DownloadSimpleIcon,
  FileCodeIcon,
  FolderOpenIcon,
  GlobeIcon,
  LinkIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
  WrenchIcon,
} from "../../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import {
  artifactFileName,
  type ArtifactSummary,
  type ArtifactVersion,
  type DriveItem,
  type DriveStatus,
  isEditableArtifactKind,
  type ModelSelection,
  polenFrameMessage,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { Markdown } from "../../../components/markdown.tsx";
import { MermaidArtifactView } from "../../../components/mermaid-block.tsx";
import { ErrorState, Loading } from "../../../components/states.tsx";
import { ApiError, api } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { DriveEditFrame, useDriveVersionNames } from "../../drive/edit-in-polen.tsx";
import { useDriveItem, useDriveLink, useDriveStatus } from "../../drive/api.ts";
import { DriveSaveDialog } from "../../drive/save-dialog.tsx";
import { DriveShareDialog } from "../../drive/share-dialog.tsx";
import { InstallAppButton } from "../../apps/install-dialog.tsx";
import { keys, useModels } from "../../../lib/queries.ts";
import { defaultSelection } from "../../../components/model-picker.tsx";
import { codeApi } from "../../code/api.ts";
import type { LivePreview } from "../../../lib/conversation-stream.ts";
import { EditableArtifactPanel } from "../editable/editable-artifact.tsx";
import { LiveArtifactPanel } from "../editable/live-artifact-panel.tsx";
import { MakeDocumentButton } from "../editable/document/make-document-button.tsx";
import { useAppliedThemeName, useCopy, usePopover } from "../shared/hooks.ts";
import { ArtifactChanges, ChangesToggle } from "../motion/artifact-changes.tsx";
import { ArtifactSkeleton } from "../motion/artifact-skeleton.tsx";
import { artifactApi, artifactKeys, useArtifact, useArtifactVersion, usePreviewUrl } from "./api.ts";
import { sessionProblemKey } from "./open-in-code.ts";
import { CodeView, highlightLanguage } from "./code-view.tsx";
import { markdownDocument, saveFile } from "./export.ts";
import { usePreviewStorage } from "./preview-storage.ts";
import { Floating } from "../../../components/floating.tsx";
import { KindTile, PanelTile } from "../shared/kind-tile.tsx";
import { ArtifactFileActions, ArtifactSub, PanelHead } from "../shared/panel-head.tsx";
import { usePanelPlace } from "../shared/panel-place.ts";

function clickDownload(href: string): void {
  const link = document.createElement("a");
  link.href = href;
  link.download = "";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function publishLinkHelp(status: DriveStatus | undefined, saved: boolean): MessageKey {
  if (!status || status.state === "ready")
    return saved ? "work.artifact.publishLinkShare" : "work.artifact.publishLinkSave";
  if (status.state === "unreachable") return "work.artifact.publishDriveUnreachable";
  return "work.artifact.publishNeedsDrive";
}

function PublishMenu({ artifact, version }: { artifact: ArtifactSummary; version: ArtifactVersion }) {
  const { t } = useI18n();
  const theme = useAppliedThemeName();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const drive = useDriveStatus();
  const driveReady = drive.data?.state === "ready";
  const link = useDriveLink("artifact", artifact.id, driveReady);
  const savedItem = useDriveItem(link.data?.itemId);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState<DriveItem | null>(null);
  const linkReady = driveReady && !link.isLoading && (!link.data || Boolean(savedItem.data) || savedItem.isError);
  const publishLink = () => {
    setOpen(false);
    if (savedItem.data) setSharing(savedItem.data);
    else setSaving(true);
  };
  const exportHtml = async () => {
    setOpen(false);
    if (artifact.kind === "markdown") {
      const name = artifactFileName(artifact.title, artifact.kind, artifact.language).replace(/\.md$/, ".html");
      saveFile(name, await markdownDocument(artifact.title, version.content), "text/html");
      return;
    }
    clickDownload(artifactApi.exportUrl(artifact.id, version.version, theme));
  };
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className="btn p sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("work.artifact.publish")}
        title={t("work.artifact.publish")}
        onClick={() => setOpen((value) => !value)}
      >
        <GlobeIcon size={15} />
        <span className="label-wide">{t("work.artifact.publish")}</span>
      </button>
      {open ? (
        <Floating
          anchor={ref}
          side="bottom"
          align="end"
          className="pop artifact-menu"
          role="menu"
          style={{ width: 300 }}
        >
          <button className="menu-row tall" role="menuitem" onClick={() => void exportHtml()}>
            <FileCodeIcon size={18} className="menu-icon" />
            <span>
              <span className="menu-title">{t("work.artifact.exportHtml")}</span>
              <span className="menu-help">{t("work.artifact.exportHtmlHelp")}</span>
            </span>
          </button>
          <button
            className="menu-row tall"
            role="menuitem"
            disabled={!linkReady}
            aria-disabled={!linkReady}
            onClick={publishLink}
          >
            <LinkIcon size={18} className="menu-icon" />
            <span>
              <span className="menu-title">{t("work.artifact.publishLink")}</span>
              <span className="menu-help">{t(publishLinkHelp(drive.data, Boolean(link.data)))}</span>
            </span>
          </button>
        </Floating>
      ) : null}
      {saving ? (
        <DriveSaveDialog
          open
          target={{ kind: "artifact", id: artifact.id, title: artifact.title }}
          onClose={() => setSaving(false)}
          onSaved={setSharing}
        />
      ) : null}
      {sharing ? <DriveShareDialog open item={sharing} onClose={() => setSharing(null)} /> : null}
    </div>
  );
}

export function useOpenInCode(artifact: ArtifactSummary, version: number, model: ModelSelection | null) {
  const { t } = useI18n();
  const models = useModels();
  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [failed, setFailed] = useState(false);

  const start = async (): Promise<string | null> => {
    setBusy(true);
    setFailed(false);
    setProblem(null);
    try {
      const prepared = await artifactApi.openInCode(artifact.id, version);
      setFolder(prepared.folder);
      const chosen = model ?? defaultSelection(models.data?.models ?? []);
      if (!chosen) {
        setProblem(sessionProblemKey("no_connection"));
        return null;
      }
      try {
        const { session } = await codeApi.createSession({
          folderPath: prepared.folder,
          model: chosen,
          text: t("work.artifact.codePrompt", { title: artifact.title }),
        });
        return `/code/${session.id}`;
      } catch (error) {
        setProblem(sessionProblemKey(error instanceof ApiError ? error.code : "unknown"));
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
    return null;
  };

  return { start, busy, folder, problem, failed };
}

function OpenInCodeButton({
  artifact,
  version,
  model,
}: {
  artifact: ArtifactSummary;
  version: number;
  model: ModelSelection | null;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { copied, copy } = useCopy();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const { start, busy, folder, problem, failed } = useOpenInCode(artifact, version, model);
  const openSession = async () => {
    const session = await start();
    if (session) navigate(session);
    else setOpen(true);
  };

  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className="btn sm"
        onClick={() => void openSession()}
        disabled={busy}
        aria-label={t("work.artifact.openInCode")}
        title={t("work.artifact.openInCode")}
      >
        {busy ? <CircleNotchIcon size={15} className="spin" /> : <TerminalWindowIcon size={15} />}
        <span className="label-wide">{t("work.artifact.openInCode")}</span>
      </button>
      {open ? (
        <Floating
          anchor={ref}
          side="bottom"
          align="end"
          className="pop artifact-menu"
          role="dialog"
          style={{ width: 340, padding: 14 }}
        >
          {failed ? (
            <div className="row" style={{ gap: 8 }}>
              <WarningCircleIcon size={16} className="muted" />
              <span style={{ fontSize: 13 }}>{t("common.somethingWrong")}</span>
            </div>
          ) : (
            <>
              <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                <FolderOpenIcon size={18} className="accent" style={{ flex: "none", marginTop: 1 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 500, fontSize: 13 }}>{t("work.artifact.sessionFailed")}</div>
                  {problem ? (
                    <div className="sub2" style={{ fontSize: 12.5, marginTop: 2 }}>
                      {t(problem)}
                    </div>
                  ) : null}
                  <div className="sub2" style={{ fontSize: 12.5, marginTop: 8 }}>
                    {t("work.artifact.folderReady")}
                  </div>
                  <code className="artifact-path">{folder}</code>
                </div>
              </div>
              <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
                <button className="btn sm" onClick={() => folder && copy(folder)}>
                  {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                  {copied ? t("common.copied") : t("work.artifact.copyPath")}
                </button>
              </div>
            </>
          )}
        </Floating>
      ) : null}
    </div>
  );
}

function PreviewFrame({
  artifact,
  version,
  onError,
}: {
  artifact: ArtifactSummary;
  version: number;
  onError: (message: string | null) => void;
}) {
  const { t } = useI18n();
  const theme = useAppliedThemeName();
  const frame = useRef<HTMLIFrameElement>(null);
  const url = usePreviewUrl(artifact.id, version, theme, true);
  usePreviewStorage(artifact.id, frame);

  useEffect(() => {
    onError(null);
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = polenFrameMessage(event.data) as { type?: unknown; message?: unknown } | null;
      if (data && data.type === "polen:artifact-error" && typeof data.message === "string") onError(data.message);
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [url.data, onError]);

  if (url.isLoading) return <Loading label={t("work.artifact.loading")} />;
  if (url.error || !url.data) return <ErrorState error={url.error} onRetry={() => void url.refetch()} />;
  return (
    <iframe
      ref={frame}
      key={url.data}
      className="artifact-frame"
      title={artifact.title}
      src={url.data}
      sandbox="allow-scripts allow-forms allow-modals"
      referrerPolicy="no-referrer"
    />
  );
}

export type ArtifactTab = "preview" | "code";

export function hasTextChanges(kind: ArtifactSummary["kind"]): boolean {
  return kind !== "image" && !isEditableArtifactKind(kind);
}

function TextChanges({ artifact, version }: { artifact: ArtifactSummary; version: ArtifactVersion }) {
  const previous = useArtifactVersion(artifact.id, version.version - 1);
  return (
    <ArtifactChanges
      before={previous.data?.content ?? null}
      after={version.content}
      from={version.version - 1}
      to={version.version}
      mono={artifact.kind !== "markdown"}
    />
  );
}

export function hasCodeTab(kind: ArtifactSummary["kind"]): boolean {
  return kind !== "code" && kind !== "image" && !isEditableArtifactKind(kind);
}

export function ArtifactView({
  artifact,
  version,
  tab,
  onPreviewError,
}: {
  artifact: ArtifactSummary;
  version: ArtifactVersion;
  tab: ArtifactTab;
  onPreviewError: (message: string | null) => void;
}) {
  const theme = useAppliedThemeName();
  if (artifact.kind === "image" && version.fileId) {
    return (
      <div className="artifact-stage">
        <img className="artifact-image" src={`/api/files/${version.fileId}`} alt={artifact.title} />
      </div>
    );
  }
  if (tab === "code" || artifact.kind === "code") {
    return (
      <CodeView
        code={version.content}
        lang={highlightLanguage(artifact.kind, artifact.language)}
        dark={theme === "dark"}
      />
    );
  }
  if (artifact.kind === "markdown") {
    return (
      <div className="artifact-doc">
        <Markdown text={version.content} />
      </div>
    );
  }
  if (artifact.kind === "mermaid") return <MermaidArtifactView code={version.content} title={artifact.title} />;
  return <PreviewFrame artifact={artifact} version={version.version} onError={onPreviewError} />;
}

export function ArtifactPanel({
  conversationId,
  artifactId,
  requestedVersion,
  model,
  busy = false,
  live = null,
  showChanges,
  onShowChanges,
  onPickVersion,
  onClose,
  openVersions = false,
  onVersionsOpened,
}: {
  conversationId: string;
  artifactId: string;
  requestedVersion: number | null;
  model: ModelSelection | null;
  busy?: boolean;
  live?: LivePreview | null;
  showChanges: boolean;
  onShowChanges: (show: boolean) => void;
  onPickVersion: (version: number) => void;
  onClose: () => void;
  openVersions?: boolean;
  onVersionsOpened?: () => void;
}) {
  const { t } = useI18n();
  const place = usePanelPlace();
  const client = useQueryClient();
  const detail = useArtifact(artifactId);
  const artifact = detail.data?.artifact ?? null;
  const known = requestedVersion !== null && artifact !== null && requestedVersion <= artifact.latestVersion;
  const versionNumber = known ? requestedVersion : (artifact?.latestVersion ?? null);
  const version = useArtifactVersion(artifact ? artifactId : null, versionNumber, { keepPrevious: true });
  const versionNames = useDriveVersionNames(artifact);
  const [tab, setTab] = useState<ArtifactTab>("preview");
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [fixing, setFixing] = useState(false);
  const refreshedFor = useRef<string | null>(null);
  const showingChanges = showChanges && versionNumber !== null && versionNumber > 1;

  useEffect(() => {
    if (!artifact || !requestedVersion || requestedVersion <= artifact.latestVersion) return;
    const key = `${artifactId}:${requestedVersion}`;
    if (refreshedFor.current === key) return;
    refreshedFor.current = key;
    void client.invalidateQueries({ queryKey: artifactKeys.detail(artifactId) });
  }, [artifact, requestedVersion, artifactId, client]);

  const askFix = async () => {
    if (!artifact || !versionNumber || !previewError) return;
    setFixing(true);
    try {
      await api.send(conversationId, {
        text: t("work.artifact.fixPrompt", { title: artifact.title, version: versionNumber, error: previewError }),
        ...(model ? { model } : {}),
      });
      setPreviewError(null);
      void client.invalidateQueries({ queryKey: keys.conversation(conversationId) });
    } finally {
      setFixing(false);
    }
  };

  if (live && isEditableArtifactKind(live.preview.kind) && !(artifact && version.data)) {
    return <LiveArtifactPanel preview={live.preview} onClose={onClose} />;
  }

  if (artifact && version.data && isEditableArtifactKind(artifact.kind)) {
    return (
      <EditableArtifactPanel
        conversationId={conversationId}
        artifact={artifact}
        version={version.data}
        versions={detail.data?.versions ?? []}
        model={model}
        busy={busy}
        live={live}
        showChanges={showChanges}
        onShowChanges={onShowChanges}
        onPickVersion={onPickVersion}
        onClose={onClose}
        openVersions={openVersions}
        {...(onVersionsOpened ? { onVersionsOpened } : {})}
      />
    );
  }

  const header = (
    <PanelHead
      tile={artifact ? <KindTile kind={artifact.kind} /> : <PanelTile tone="neutral">{null}</PanelTile>}
      title={artifact?.title ?? ""}
      closeLabel={t("work.artifact.close")}
      onClose={onClose}
      sub={
        artifact && versionNumber ? (
          <ArtifactSub
            artifact={artifact}
            author={version.data?.author}
            version={versionNumber}
            createdAt={version.data?.createdAt ?? null}
            versions={detail.data?.versions ?? []}
            names={versionNames}
            onPick={onPickVersion}
            openVersions={openVersions}
            {...(onVersionsOpened ? { onVersionsOpened } : {})}
          />
        ) : null
      }
      actions={
        <>
          {artifact && hasCodeTab(artifact.kind) ? (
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
          {artifact && versionNumber && versionNumber > 1 && hasTextChanges(artifact.kind) ? (
            <ChangesToggle showing={showingChanges} onToggle={() => onShowChanges(!showingChanges)} />
          ) : null}
          {artifact && versionNumber && !isEditableArtifactKind(artifact.kind) ? (
            <>
              {artifact.kind === "markdown" ? <MakeDocumentButton artifact={artifact} version={versionNumber} /> : null}
              <button
                className="ib artifact-download"
                aria-label={t("work.artifact.download")}
                title={t("work.artifact.download")}
                onClick={() => clickDownload(artifactApi.downloadUrl(artifact.id, versionNumber))}
              >
                <DownloadSimpleIcon size={17} />
              </button>
              <OpenInCodeButton artifact={artifact} version={versionNumber} model={model} />
              <InstallAppButton artifact={artifact} />
              <ArtifactFileActions artifact={artifact} sharable={false} />
              {version.data ? <PublishMenu artifact={artifact} version={version.data} /> : null}
            </>
          ) : null}
        </>
      }
    />
  );

  let body;
  if (detail.isLoading || (artifact && version.isLoading)) {
    body = <ArtifactSkeleton kind={artifact?.kind ?? null} label={t("work.artifact.loading")} />;
  } else if (detail.error instanceof ApiError && detail.error.status === 404) {
    body = (
      <div className="center-state">
        <div className="box">
          <WarningCircleIcon size={22} className="muted" />
          <div style={{ fontWeight: 500 }}>{t("work.artifact.notFound")}</div>
        </div>
      </div>
    );
  } else if (detail.error || version.error || !artifact || !version.data) {
    body = (
      <ErrorState
        error={detail.error ?? version.error}
        onRetry={() => {
          void detail.refetch();
          void version.refetch();
        }}
      />
    );
  } else if (showingChanges) {
    body = <TextChanges artifact={artifact} version={version.data} />;
  } else {
    body = <ArtifactView artifact={artifact} version={version.data} tab={tab} onPreviewError={setPreviewError} />;
  }

  return (
    <section className="artifact-panel" aria-label={artifact?.title ?? t("work.artifact.loading")}>
      {header}
      {artifact ? (
        <DriveEditFrame artifact={artifact}>
          <div className="artifact-body">{body}</div>
        </DriveEditFrame>
      ) : (
        <div className="artifact-body">{body}</div>
      )}
      {previewError && tab === "preview" ? (
        <div className="notice error artifact-error" role="alert">
          <WarningCircleIcon size={18} />
          <div className="nx" style={{ flex: 1, minWidth: 0 }}>
            <div className="nt">{t("work.artifact.previewError")}</div>
            <div className="artifact-error-text">{previewError}</div>
          </div>
          <button className="btn sm" onClick={() => void askFix()} disabled={fixing}>
            {fixing ? <CircleNotchIcon size={14} className="spin" /> : <WrenchIcon size={14} />}
            {t("work.artifact.askFix")}
          </button>
        </div>
      ) : null}
      {place && artifact && version.data ? (
        <place.Bar
          file={{
            artifact,
            version: version.data,
            raw: version.data.content,
            shownId: artifact.id,
            versions: detail.data?.versions ?? [],
            names: versionNames,
            model,
            startTarget: null,
            changes:
              version.data.version > 1 && hasTextChanges(artifact.kind)
                ? { on: showingChanges, onToggle: () => onShowChanges(!showingChanges) }
                : null,
            code: hasCodeTab(artifact.kind)
              ? { on: tab === "code", onToggle: () => setTab(tab === "code" ? "preview" : "code") }
              : null,
            writing: false,
            openVersions,
            ...(onVersionsOpened ? { onVersionsOpened } : {}),
            onPickVersion,
            onSend: null,
          }}
        />
      ) : null}
    </section>
  );
}
