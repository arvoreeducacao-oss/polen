import {
  CheckCircleIcon,
  CircleNotchIcon,
  CornersOutIcon,
  ExportIcon,
  FileArrowDownIcon,
  PrinterIcon,
  ProjectorScreenIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { SearchIcon } from "../../../components/icons.tsx";
import { Suspense, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { artifactFileName, type ArtifactActivity, type ArtifactSummary, type MessageSelection } from "@polen/shared";
import { useI18n } from "../../../lib/i18n.tsx";
import { shortcutText } from "../../../lib/keyboard.ts";
import { useBackCloses } from "../../../phone/back-guard.tsx";
import { useArtifactVersion } from "../artifacts/api.ts";
import { printHtml, saveBlob } from "../artifacts/export.ts";
import { ArtifactProgress } from "../motion/artifact-progress.tsx";
import { usePolenChangePhase } from "../motion/change-highlight.ts";
import { useAppliedThemeName, usePopover } from "../shared/hooks.ts";
import { askDocument } from "./document/document-requests.ts";
import { EditorLeadContext } from "./editor-lead.ts";
import { UnsupportedKind, type EditableKindEntry } from "./kind-view.tsx";
import { editableKindViewFor } from "./registry.ts";
import type { DraftStatus, EditableDraft } from "./use-editable-draft.ts";

export function exportFileName(artifact: Pick<ArtifactSummary, "title" | "kind">, extension: string): string {
  return artifactFileName(artifact.title, artifact.kind, null).replace(/\.json$/, `.${extension}`);
}

export function DraftState({ status }: { status: DraftStatus }) {
  const { t } = useI18n();
  if (status === "saving") {
    return (
      <span className="draft-state" role="status">
        <CircleNotchIcon size={14} className="spin" />
        {t("work.editable.saving")}
      </span>
    );
  }
  if (status === "saved") {
    return (
      <span className="draft-state" role="status">
        <CheckCircleIcon size={14} className="accent" />
        {t("work.editable.saved")}
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="draft-state bad" role="alert">
        <WarningCircleIcon size={14} />
        {t("work.editable.failed")}
      </span>
    );
  }
  return null;
}

export function EditableFindButton({
  artifact,
  shownId = artifact.id,
}: {
  artifact: ArtifactSummary;
  shownId?: string;
}) {
  const { t } = useI18n();
  if (artifact.kind !== "document") return null;
  const label = t("work.document.find.open");
  return (
    <button
      type="button"
      className="btn sm"
      aria-label={label}
      title={`${label} (${shortcutText("Mod+F")})`}
      onClick={() => askDocument(shownId, "find")}
    >
      <SearchIcon size={15} />
    </button>
  );
}

export function EditableExportMenu({ artifact, raw }: { artifact: ArtifactSummary; raw: string }) {
  const { t } = useI18n();
  const theme = useAppliedThemeName();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const entry = editableKindViewFor(artifact.kind);
  if (!entry || entry.exporters.length === 0) return null;

  const run = async (id: string) => {
    const exporter = entry.exporters.find((candidate) => candidate.id === id);
    if (!exporter) return;
    setBusy(id);
    setFailed(false);
    try {
      const blob = await exporter.run(raw, { artifactId: artifact.id, title: artifact.title, theme });
      setOpen(false);
      if (exporter.delivery === "print") await printHtml(await blob.text());
      else saveBlob(exportFileName(artifact, exporter.extension), blob);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className="btn sm"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        title={t("work.editable.export")}
      >
        <ExportIcon size={15} />
        <span className="label-wide">{t("work.editable.export")}</span>
      </button>
      {open ? (
        <div className="pop artifact-menu" role="menu" style={{ right: 0, top: 36, width: 320 }}>
          {entry.exporters.map((exporter) => (
            <button
              key={exporter.id}
              className="menu-row tall"
              role="menuitem"
              disabled={busy !== null}
              onClick={() => void run(exporter.id)}
            >
              {busy === exporter.id ? (
                <CircleNotchIcon size={18} className="menu-icon spin" />
              ) : exporter.delivery === "print" ? (
                <PrinterIcon size={18} className="menu-icon" />
              ) : (
                <FileArrowDownIcon size={18} className="menu-icon" />
              )}
              <span>
                <span className="menu-title">{t(exporter.labelKey)}</span>
                <span className="menu-help">{t(exporter.helpKey)}</span>
              </span>
            </button>
          ))}
          {failed ? (
            <p className="menu-help draft-export-failed" role="alert">
              {t("work.editable.exportFailed")}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function EditableDownload({
  layout = "menu",
  artifact,
  shownId = artifact.id,
  raw,
  disabled = false,
  onSend,
}: {
  layout?: "menu" | "list";
  artifact: ArtifactSummary;
  shownId?: string;
  raw: string;
  disabled?: boolean;
  onSend: ((text: string) => Promise<void>) | null;
}) {
  const Download = editableKindViewFor(artifact.kind)?.Download;
  if (!Download) return null;
  return (
    <Suspense fallback={null}>
      <Download
        layout={layout}
        artifactId={shownId}
        title={artifact.title}
        raw={raw}
        disabled={disabled}
        onSend={onSend}
      />
    </Suspense>
  );
}

export function Presentation({
  Presenter,
  title,
  raw,
  startTarget,
  onExit,
}: {
  Presenter: NonNullable<EditableKindEntry["Presenter"]>;
  title: string;
  raw: string;
  startTarget: string | null;
  onExit: () => void;
}) {
  const theme = useAppliedThemeName();
  const ref = useRef<HTMLDivElement>(null);
  const exit = useRef(onExit);
  exit.current = onExit;
  useBackCloses(true, onExit);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.focus();
    void node.requestFullscreen?.().catch(() => undefined);
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) exit.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.fullscreenElement) exit.current();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("keydown", onKeyDown);
      if (document.fullscreenElement === node) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  return createPortal(
    <div className="editable-present" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}>
      <Presenter raw={raw} title={title} theme={theme} startTarget={startTarget} onExit={() => exit.current()} />
    </div>,
    document.body,
  );
}

export function EditablePresentButton({
  artifact,
  raw,
  startTarget = null,
}: {
  artifact: ArtifactSummary;
  raw: string;
  startTarget?: string | null;
}) {
  const { t } = useI18n();
  const [presenting, setPresenting] = useState(false);
  const entry = editableKindViewFor(artifact.kind);
  const Presenter = entry?.Presenter;
  if (!Presenter) return null;
  const label = t(entry.watched ? "video.fullScreen" : "work.editable.present");
  const Icon = entry.watched ? CornersOutIcon : ProjectorScreenIcon;
  return (
    <>
      <button className="btn sm" onClick={() => setPresenting(true)} aria-label={label} title={label}>
        <Icon size={15} />
        <span className="label-wide">{label}</span>
      </button>
      {presenting ? (
        <Presentation
          Presenter={Presenter}
          title={artifact.title}
          raw={raw}
          startTarget={startTarget}
          onExit={() => setPresenting(false)}
        />
      ) : null}
    </>
  );
}

export function EditableSurface({
  artifact,
  version,
  draft,
  readOnlyReason,
  onAskPolen,
  onFocusTarget,
  activity = null,
  live = null,
  notices = true,
  onOpenLatest,
}: {
  artifact: ArtifactSummary;
  version: number;
  draft: EditableDraft;
  readOnlyReason: "old_version" | "ai_writing" | null;
  onAskPolen: ((selection: MessageSelection, text?: string) => void) | null;
  onFocusTarget?: (target: string | null) => void;
  activity?: ArtifactActivity | null;
  live?: { raw: string; focus: string | null; activity: ArtifactActivity | null } | null;
  notices?: boolean;
  onOpenLatest?: () => void;
}) {
  const { t } = useI18n();
  const theme = useAppliedThemeName();
  const entry = editableKindViewFor(artifact.kind);
  const lead = useContext(EditorLeadContext);
  const changePhase = usePolenChangePhase(artifact.id, version);
  const previous = useArtifactVersion(changePhase && version > 1 ? artifact.id : null, version - 1);
  if (!entry) return <UnsupportedKind />;
  return (
    <div className="editable-surface">
      {!notices ? null : draft.status === "conflict" ? (
        <div className="notice editable-notice" role="alert">
          <WarningCircleIcon size={18} />
          <div className="nx" style={{ flex: 1, minWidth: 0 }}>
            <div className="nt">{t("work.editable.conflict.title")}</div>
            <div>{t("work.editable.conflict.text")}</div>
          </div>
          <button className="btn sm" onClick={() => void draft.takeLatest()}>
            {t("work.editable.conflict.takeLatest")}
          </button>
          <button className="btn sm p" onClick={() => void draft.keepMine()}>
            {t("work.editable.conflict.keepMine")}
          </button>
        </div>
      ) : readOnlyReason === "old_version" ? (
        <div className="notice info editable-notice" role="status">
          <div className="nx" style={{ flex: 1, minWidth: 0 }}>
            {t("work.editable.readOnlyOld", { version })}
          </div>
          {onOpenLatest ? (
            <button className="btn sm p" onClick={onOpenLatest}>
              {t("work.editable.openLatest")}
            </button>
          ) : null}
        </div>
      ) : readOnlyReason === "ai_writing" ? (
        <ArtifactProgress activity={live?.activity ?? activity} fallback={t("work.editable.aiWriting")} />
      ) : null}
      <div className="editable-editor">
        {lead}
        <entry.Editor
          artifactId={artifact.id}
          version={version}
          title={artifact.title}
          raw={live?.raw ?? draft.raw}
          readOnly={live !== null || readOnlyReason !== null || draft.status === "conflict"}
          theme={theme}
          onChange={draft.onChange}
          onAskPolen={(selection, text) => onAskPolen?.({ ...selection, title: artifact.title }, text)}
          onFocusTarget={onFocusTarget}
          previousRaw={changePhase ? (previous.data?.content ?? null) : null}
          changePhase={changePhase}
          writing={live ? { focus: live.focus } : null}
        />
      </div>
    </div>
  );
}
