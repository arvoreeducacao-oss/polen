import { ArrowClockwiseIcon, ArrowsOutSimpleIcon } from "../../components/icons.tsx";
import { useContext, useMemo, useRef } from "react";
import type { DriveItem, DriveManifest } from "@polen/shared";
import { ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { CodeView, highlightLanguage } from "../work/artifacts/code-view.tsx";
import type { EditableEditorProps, EditableKindEntry } from "../work/editable/kind-view.tsx";
import { Presentation } from "../work/editable/editable-surface.tsx";
import { EditorLeadContext } from "../work/editable/editor-lead.ts";
import { editableKindViewFor } from "../work/editable/registry.ts";
import { useAppliedThemeName } from "../work/shared/hooks.ts";
import { useFrameStorage } from "../work/artifacts/preview-storage.ts";
import { useDriveFileText, useDrivePreviewUrl, useDriveVersion } from "./api.ts";
import { driveItemStorageHost } from "./artifact-storage.ts";
import { driveFrameSandbox } from "./frame-sandbox.ts";
import { ArtifactLoading } from "./item-skeleton.tsx";
import type { DocumentRoomBinding } from "../work/editable/document/document-room.ts";
import { EditableImageSourceContext } from "../work/editable/images.tsx";
import { FramePictureServerContext, drivePictureServer } from "../work/editable/design/frame-picture-server.ts";
import { useDriveImageSource } from "./room-images.ts";
import { usePagePassages, type PagePassages } from "./page-passages.ts";

export type ArtifactManifest = Extract<DriveManifest, { kind: "artifact" }>;
export type ArtifactTab = "preview" | "code";

export function hasPreviewTab(manifest: DriveManifest): manifest is ArtifactManifest {
  return manifest.kind === "artifact" && manifest.artifactKind !== "code" && manifest.artifactKind !== "image";
}

const ignore = () => undefined;

const noPassages: PagePassages = {
  marks: [],
  pieces: [],
  draft: null,
  pointing: false,
  focused: null,
  onFocus: ignore,
  onComment: null,
  onPoint: null,
};

export type ArtifactPreviewMode = "code" | "editor" | "frame";

export function artifactPreviewMode(manifest: ArtifactManifest, tab: ArtifactTab): ArtifactPreviewMode {
  if (manifest.artifactKind === "code" || (tab === "code" && hasPreviewTab(manifest))) return "code";
  return editableKindViewFor(manifest.artifactKind) ? "editor" : "frame";
}

export const changeKinds: ReadonlySet<string> = new Set(["spreadsheet", "document"]);

function EditablePreview({
  item,
  version,
  manifest,
  entry,
  showChanges,
  room,
  roomLocked,
  opening,
  onAskPolen,
}: {
  item: DriveItem;
  version: number;
  manifest: ArtifactManifest;
  entry: EditableKindEntry;
  showChanges: boolean;
  room: DocumentRoomBinding | null;
  roomLocked: boolean;
  opening: boolean;
  onAskPolen: EditableEditorProps<unknown>["onAskPolen"];
}) {
  const theme = useAppliedThemeName();
  const source = useDriveFileText(item.id, manifest.content, true);
  const previous = useDriveVersion(item.id, showChanges && version > 1 ? version - 1 : 0);
  const previousManifest = previous.data?.manifest;
  const previousArtifact = previousManifest?.kind === "artifact" ? previousManifest : null;
  const previousSource = useDriveFileText(
    item.id,
    previousArtifact?.content ?? manifest.content,
    previousArtifact !== null,
  );
  const previousRaw = showChanges && previousArtifact ? (previousSource.data ?? null) : null;
  const lead = useContext(EditorLeadContext);
  if (source.isLoading) return <ArtifactLoading kind={manifest.artifactKind} />;
  if (source.error || source.data === undefined) {
    return <ErrorState error={source.error} onRetry={() => void source.refetch()} />;
  }
  return (
    <div className={`editable-surface drive-editable-preview kind-${manifest.artifactKind}`}>
      <div className="editable-editor">
        {lead}
        <entry.Editor
          artifactId={item.id}
          version={version}
          title={item.title}
          raw={source.data}
          previousRaw={previousRaw}
          changePhase={previousRaw === null ? null : "on"}
          readOnly={room === null || roomLocked}
          opening={opening}
          theme={theme}
          onChange={ignore}
          onAskPolen={onAskPolen}
          room={room}
        />
      </div>
    </div>
  );
}

export function DrivePresentation({
  item,
  manifest,
  startTarget,
  onExit,
}: {
  item: DriveItem;
  manifest: ArtifactManifest;
  startTarget: string | null;
  onExit: () => void;
}) {
  const source = useDriveFileText(item.id, manifest.content, true);
  const Presenter = editableKindViewFor(manifest.artifactKind)?.Presenter;
  if (!Presenter || source.data === undefined) return null;
  return (
    <Presentation
      Presenter={Presenter}
      title={item.title}
      raw={source.data}
      startTarget={startTarget}
      onExit={onExit}
    />
  );
}

const runnableKinds: ReadonlySet<string> = new Set(["html", "react"]);
const goesFullScreen = typeof Element !== "undefined" && "requestFullscreen" in Element.prototype;

function AppFrame({
  item,
  manifest,
  src,
  links,
  openedAt,
  passages,
  onReload,
}: {
  item: DriveItem;
  manifest: ArtifactManifest;
  src: string;
  links: boolean;
  openedAt: number;
  passages: PagePassages;
  onReload: () => void;
}) {
  const { t } = useI18n();
  const frame = useRef<HTMLIFrameElement>(null);
  useFrameStorage(item.id, driveItemStorageHost, frame);
  const sendPassages = usePagePassages(frame, "document", passages);
  const runnable = runnableKinds.has(manifest.artifactKind);
  return (
    <div className={`drive-app${runnable ? "" : " plain"}`}>
      {runnable ? (
        <div className="drive-app-bar">
          <span className="drive-app-dot" aria-hidden="true" />
          <span>{t("drive.app.running")}</span>
          <span className="sp" />
          <button type="button" className="btn sm" onClick={onReload}>
            <ArrowClockwiseIcon size={15} weight="bold" />
            {t("drive.app.reload")}
          </button>
          {goesFullScreen ? (
            <button type="button" className="btn sm" onClick={() => void frame.current?.requestFullscreen?.()}>
              <ArrowsOutSimpleIcon size={15} weight="bold" />
              {t("drive.app.fullscreen")}
            </button>
          ) : null}
        </div>
      ) : null}
      <iframe
        ref={frame}
        key={openedAt}
        className="artifact-frame"
        onLoad={sendPassages}
        title={item.title}
        src={src}
        sandbox={driveFrameSandbox(links)}
        referrerPolicy="no-referrer"
      />
    </div>
  );
}

export function ArtifactView({
  item,
  version,
  manifest,
  tab,
  showChanges,
  room = null,
  roomLocked = false,
  opening = false,
  onAskPolen = null,
  passages = noPassages,
}: {
  item: DriveItem;
  version: number;
  manifest: ArtifactManifest;
  tab: ArtifactTab;
  showChanges: boolean;
  room?: DocumentRoomBinding | null;
  roomLocked?: boolean;
  opening?: boolean;
  onAskPolen?: EditableEditorProps<unknown>["onAskPolen"];
  passages?: PagePassages;
}) {
  const theme = useAppliedThemeName();
  const mode = artifactPreviewMode(manifest, tab);
  const showCode = mode === "code";
  const editable = mode === "editor" ? editableKindViewFor(manifest.artifactKind) : null;
  const url = useDrivePreviewUrl(item.id, version, theme, mode === "frame");
  const source = useDriveFileText(item.id, manifest.content, showCode);
  const images = useDriveImageSource(item.id, manifest.files, room);
  const pictureServer = useMemo(() => drivePictureServer(item.id), [item.id]);
  if (editable) {
    return (
      <EditableImageSourceContext.Provider value={images}>
        <FramePictureServerContext.Provider value={pictureServer}>
          <EditablePreview
            item={item}
            version={version}
            manifest={manifest}
            entry={editable}
            showChanges={showChanges}
            room={room}
            roomLocked={roomLocked}
            opening={opening}
            onAskPolen={onAskPolen}
          />
        </FramePictureServerContext.Provider>
      </EditableImageSourceContext.Provider>
    );
  }
  if (showCode) {
    if (source.isLoading) return <Loading />;
    if (source.error || source.data === undefined) {
      return <ErrorState error={source.error} onRetry={() => void source.refetch()} />;
    }
    return (
      <CodeView
        code={source.data}
        lang={highlightLanguage(manifest.artifactKind, manifest.language)}
        dark={theme === "dark"}
      />
    );
  }
  if (url.isLoading) return <ArtifactLoading kind={manifest.artifactKind} />;
  if (url.error || !url.data) return <ErrorState error={url.error} onRetry={() => void url.refetch()} />;
  return (
    <AppFrame
      item={item}
      manifest={manifest}
      src={url.data.url}
      links={url.data.links}
      openedAt={url.dataUpdatedAt}
      passages={passages}
      onReload={() => void url.refetch()}
    />
  );
}
