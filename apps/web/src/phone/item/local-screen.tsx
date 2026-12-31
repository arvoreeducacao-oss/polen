import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import {
  isEditableArtifactKind,
  type ArtifactKind,
  type ArtifactSummary,
  type ArtifactVersion,
  type LibraryFile,
} from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { useArtifactFile, useUploadedFile } from "../../screens/files/file-state.ts";
import { artifactItem, fileCategory, fileItem, type LibraryItem } from "../../screens/files/library.ts";
import { ArtifactView, hasCodeTab } from "../../screens/work/artifacts/artifact-panel.tsx";
import { useEditableFile } from "../../screens/work/editable/editable-artifact.tsx";
import { EditableSurface, Presentation } from "../../screens/work/editable/editable-surface.tsx";
import { editableKindViewFor } from "../../screens/work/editable/registry.ts";
import type { DraftStatus } from "../../screens/work/editable/use-editable-draft.ts";
import { useDriveActions, type DriveStep } from "../drive/drive-actions.tsx";
import { localOriginal } from "../drive/originals.ts";
import { homePath } from "../drive/paths.ts";
import { useLeave } from "../leave.ts";
import { PhoneStage } from "../slides/presenter-view.tsx";
import { useSlideCount } from "../slides/slide-room.ts";
import { SlidesPlace } from "../slides/slides-place.tsx";
import { fileAskLabel, isSlideKind, localFlow, opensWithTitle } from "./item-shape.ts";
import { AskLocalDock, ConflictDock, OldLocalDock } from "./local-dock.tsx";
import { LocalMore, type LocalMade, type LocalVersions } from "./local-more.tsx";
import { LocalClosed, LocalLoading, LocalRoom } from "./local-room.tsx";
import { isPdf, LocalPdf } from "./pdf-room.tsx";
import { PictureStage } from "./picture-stage.tsx";
import { PlainFile } from "./plain-file.tsx";

type ArtifactPage = ReturnType<typeof useArtifactFile>;
type Loaded = { page: ArtifactPage; artifact: ArtifactSummary; version: ArtifactVersion };

const nothing = () => undefined;

function useLocalSheets(local: LibraryItem, more: Pick<Parameters<typeof LocalMore>[0], "made" | "versions" | "code">) {
  const actions = useDriveActions();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const step = (next: DriveStep) => {
    setOpen(false);
    actions.start(next);
  };
  return {
    onMore: () => setOpen(true),
    sheets: (
      <>
        {open ? <LocalMore local={local} {...more} onStep={step} onClose={close} /> : null}
        {actions.sheets}
      </>
    ),
  };
}

function versionsOf({ page, artifact, version }: Loaded): LocalVersions {
  return { list: page.versions, shown: version.version, latest: artifact.latestVersion, onPick: page.pick };
}

function StateLine({ status, version, latest }: { status: DraftStatus; version: ArtifactVersion; latest: number }) {
  const { t, relativeTime } = useI18n();
  if (status === "saving") return <span role="status">{t("work.editable.saving")}</span>;
  if (status === "saved") return <span role="status">{t("work.editable.saved")}</span>;
  if (status === "failed")
    return (
      <span className="ph-line-wrong" role="alert">
        {t("work.editable.failed")}
      </span>
    );
  const when = relativeTime(version.createdAt);
  return version.version === latest ? (
    when
  ) : (
    <span className="num">{`${t("work.artifact.version", { version: version.version })} · ${when}`}</span>
  );
}

function LocalLead({ title, repeated, line }: { title: string; repeated: boolean; line: ReactNode }) {
  return (
    <header className="ph-item-lead">
      {repeated ? null : <h1>{title}</h1>}
      <div className="ph-item-by">
        <span className="ph-grow ph-cut">{line}</span>
      </div>
    </header>
  );
}

function EditableLocal(loaded: Loaded) {
  const { page, artifact, version } = loaded;
  const { plural } = useI18n();
  const { reason, draft, setFocus, onSend, onAskPolen, onOpenChat } = useEditableFile(artifact, version);
  const offline = useOffline();
  const [presenting, setPresenting] = useState<{ from: string | null } | null>(null);
  const stopPresenting = useCallback(() => setPresenting(null), []);
  const presentFrom = useCallback((from: string) => setPresenting({ from }), []);
  const slides = isSlideKind(artifact.kind);
  const counted = useSlideCount(`${artifact.id}:${version.version}`);
  const entry = editableKindViewFor(artifact.kind);
  const Presenter = entry?.Presenter ?? null;
  const { onMore, sheets } = useLocalSheets(artifactItem(artifact), {
    made: { artifact, version, raw: draft.raw, onSend },
    versions: versionsOf(loaded),
  });
  const isDocument = artifact.kind === "document";
  const repeated = useMemo(
    () => isDocument && opensWithTitle(version.content, artifact.title),
    [isDocument, version.content, artifact.title],
  );
  const failed = draft.status === "failed";
  const line = (status: DraftStatus) => (
    <>
      {status === "idle" && counted.count !== null ? `${plural("phoneScreens.slides.count", counted.count)} · ` : null}
      <StateLine status={status} version={version} latest={artifact.latestVersion} />
    </>
  );
  const onAsk = offline ? null : onOpenChat;
  const dock =
    reason === "old_version" ? (
      <OldLocalDock artifactId={artifact.id} version={version.version} onLatest={() => page.pick(null)} />
    ) : draft.status === "conflict" ? (
      <ConflictDock draft={draft} />
    ) : onAsk || Presenter ? (
      <AskLocalDock
        label={
          slides
            ? "phoneScreens.slides.change"
            : artifact.kind === "spreadsheet"
              ? "phoneScreens.item.askSheet"
              : "phoneScreens.item.askFile"
        }
        isVideo={artifact.kind === "video"}
        slides={slides}
        onAsk={onAsk}
        onPresent={Presenter ? () => setPresenting({ from: null }) : null}
      />
    ) : null;
  return (
    <LocalRoom
      title={artifact.title}
      line={line(draft.status)}
      place={`${artifact.id}:${version.version}`}
      lead={
        isDocument ? (
          <LocalLead title={artifact.title} repeated={repeated} line={line(failed ? "idle" : draft.status)} />
        ) : null
      }
      loud={failed}
      flow={localFlow(artifact.kind, false)}
      dock={dock}
      asksCells={onAsk !== null}
      onMore={onMore}
      sheets={
        <>
          {sheets}
          {presenting && Presenter ? (
            <PhoneStage>
              <Presentation
                Presenter={Presenter}
                title={artifact.title}
                raw={draft.raw}
                startTarget={presenting.from}
                onExit={stopPresenting}
              />
            </PhoneStage>
          ) : null}
        </>
      }
    >
      <SlidesPlace onPresent={Presenter ? presentFrom : null} onAsk={null} onComment={null} onCount={counted.onCount}>
        <div className={`ph-local drive-editable-preview kind-${artifact.kind}`}>
          <EditableSurface
            artifact={artifact}
            version={version.version}
            draft={draft}
            readOnlyReason={reason}
            onAskPolen={onAskPolen}
            onFocusTarget={setFocus}
            notices={false}
          />
        </div>
      </SlidesPlace>
    </LocalRoom>
  );
}

function ShownLocal(loaded: Loaded) {
  const { page, artifact, version } = loaded;
  const navigate = useNavigate();
  const offline = useOffline();
  const [showsCode, setShowsCode] = useState(false);
  const made: LocalMade = { artifact, version, raw: version.content, onSend: null };
  const { onMore, sheets } = useLocalSheets(artifactItem(artifact), {
    made,
    versions: versionsOf(loaded),
    code: hasCodeTab(artifact.kind) ? { on: showsCode, onToggle: () => setShowsCode((on) => !on) } : null,
  });
  const { conversationId } = artifact;
  const dock =
    version.version !== artifact.latestVersion ? (
      <OldLocalDock artifactId={artifact.id} version={version.version} onLatest={() => page.pick(null)} />
    ) : conversationId && !offline ? (
      <AskLocalDock
        label={artifact.kind === "image" ? "phoneScreens.item.askImage" : "phoneScreens.item.askFile"}
        onAsk={() => navigate(`/c/${conversationId}?artifact=${artifact.id}`)}
      />
    ) : null;
  return (
    <LocalRoom
      title={artifact.title}
      line={<StateLine status="idle" version={version} latest={artifact.latestVersion} />}
      place={`${artifact.id}:${version.version}`}
      flow={localFlow(artifact.kind, showsCode)}
      dock={dock}
      onMore={onMore}
      sheets={sheets}
    >
      <ArtifactView
        artifact={artifact}
        version={version}
        tab={showsCode ? "code" : "preview"}
        onPreviewError={nothing}
      />
    </LocalRoom>
  );
}

function LocalArtifact({ id }: { id: string }) {
  const page = useArtifactFile(id, { keepPrevious: true });
  const { detail, artifact, version } = page;
  const kind: ArtifactKind | null = artifact?.kind ?? null;
  if (detail.isLoading || (artifact && version.isLoading)) return <LocalLoading kind={kind} />;
  if (!artifact) return <LocalClosed error={detail.error} onRetry={detail.refetch} />;
  if (!version.data) return <LocalClosed error={version.error} onRetry={version.refetch} />;
  const loaded: Loaded = { page, artifact, version: version.data };
  return isEditableArtifactKind(artifact.kind) ? <EditableLocal {...loaded} /> : <ShownLocal {...loaded} />;
}

function UploadedFile({ file }: { file: LibraryFile }) {
  const { relativeTime } = useI18n();
  const navigate = useNavigate();
  const offline = useOffline();
  const leave = useLeave(homePath);
  const local = fileItem(file);
  const { onMore, sheets } = useLocalSheets(local, {});
  const { conversation } = file;
  const isImage = file.kind === "image";
  const plain = (
    <PlainFile
      name={file.name}
      size={file.size}
      mediaType={file.mime}
      category={fileCategory(file)}
      original={{ id: "original", way: "file", make: () => localOriginal(local) }}
    />
  );
  return (
    <LocalRoom
      title={file.name}
      line={relativeTime(file.createdAt)}
      place={file.id}
      flow={isImage ? "fit" : "under"}
      dock={
        conversation && !offline ? (
          <AskLocalDock label={fileAskLabel(file.mime)} onAsk={() => navigate(`/c/${conversation.id}`)} />
        ) : null
      }
      onMore={onMore}
      sheets={sheets}
    >
      {isImage ? (
        <PictureStage src={`/api/files/${file.id}`} name={file.name} onEnd={leave} />
      ) : isPdf({ mediaType: file.mime, size: file.size }) ? (
        <LocalPdf id={file.id} name={file.name} fallback={plain} />
      ) : (
        plain
      )}
    </LocalRoom>
  );
}

function LocalUpload({ id }: { id: string }) {
  const { files, file } = useUploadedFile(id);
  if (files.isLoading) return <LocalLoading kind={null} />;
  if (!file) return <LocalClosed missing={files.isSuccess} error={files.error} onRetry={files.refetch} />;
  return <UploadedFile file={file} />;
}

export function PhoneLocalFile() {
  const { fileId = "" } = useParams();
  return fileId.startsWith("art_") ? (
    <LocalArtifact key={fileId} id={fileId} />
  ) : (
    <LocalUpload key={fileId} id={fileId} />
  );
}
