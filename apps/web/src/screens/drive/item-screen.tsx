import {
  ArrowBendUpRightIcon,
  ArrowLeftIcon,
  CaretRightIcon,
  ChatCenteredTextIcon,
  CircleNotchIcon,
  ClockCounterClockwiseIcon,
  CloudSlashIcon,
  CodeIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FileIcon,
  GifIcon,
  HardDrivesIcon,
  InfoIcon,
  LockSimpleIcon,
  PencilSimpleIcon,
  PlayIcon,
  ShieldCheckIcon,
  SparkleIcon,
  UserPlusIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { SearchIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import {
  brand,
  canDo,
  driveBlobRefs,
  drivePageContextTab,
  drivePageLinkTabs,
  drivePageTrail,
  type DriveBlobRef,
  type DriveCommentAnchor,
  type DriveFrameAnchor,
  type DriveSlideAnchor,
  type DriveBoardAnchor,
  type DriveBoardPieceKind,
  type DriveCellAnchor,
  type DriveCellShift,
  type DriveItem,
  type DriveManifest,
  type DriveMe,
  type DriveRole,
  type DriveVersionSummary,
  type DesignFrame,
  type DesignFrameChange,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { formatBytes } from "../../components/composer.tsx";
import { Markdown } from "../../components/markdown.tsx";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { shortcutText } from "../../lib/keyboard.ts";
import { usePhoneWidth } from "../../lib/layout.tsx";
import { ScreenHead } from "../../phone/plain-screen.tsx";
import { CodeView } from "../work/artifacts/code-view.tsx";
import { askDocument } from "../work/editable/document/document-requests.ts";
import { editableKindViewFor } from "../work/editable/registry.ts";
import { videoDownloads } from "../work/editable/video/downloads.ts";
import { useAppliedThemeName } from "../work/shared/hooks.ts";
import {
  downloadDriveFile,
  driveApi,
  driveKeys,
  useDriveComments,
  useDriveFileBlob,
  useDriveFileText,
  useDriveItem,
  useDriveLinks,
  useDriveVersion,
  useDriveVersions,
} from "./api.ts";
import {
  blockCounts,
  openCount,
  rowCounts,
  rowKeyOf,
  slideCounts,
  threadsOf,
  type LiveSlide,
  type PassageTarget,
} from "./comment-threads.ts";
import { initials } from "../company/format.ts";
import {
  SlideCommentsContext,
  type SlideComments,
  type SlideMark,
} from "../work/editable/presentation/slide-comments.ts";
import { BoardCommentsContext, type BoardComments, type BoardMark } from "../work/editable/board/board-comments.ts";
import {
  SheetCommentsContext,
  type CellMark,
  type SheetComments,
} from "../work/editable/spreadsheet/sheet-comments.ts";
import { Film } from "../work/editable/video/film.tsx";
import {
  filmThreads,
  VideoCommentsContext,
  videoThreads,
  type FilmComments,
  type VideoComments,
} from "../work/editable/video/video-comments.ts";
import { RowCommentsContext, type RowAnchor, type RowComments } from "../work/editable/document/row-comments.tsx";
import { BlockCommentsContext, type BlockComments, type BlockMark } from "../work/editable/document/block-comments.tsx";
import {
  FrameCommentsContext,
  pinAuthorOf,
  sameFrameNames,
  type FrameComments,
  type FramePin,
} from "../work/editable/design/frame-comments.tsx";
import {
  FrameLinksContext,
  SelectedFrameContext,
  VersionFrameContext,
  type FrameLinks,
  type VersionFrame,
} from "../work/editable/design/version-frame.tsx";
import { oldDesignFrame, restoreDesignFrame, roomHasDesign } from "../work/editable/design/restore-frame.ts";
import { listedRoomKind, roomKindOf } from "./chat-room.ts";
import type { CommentsFocus } from "./comments.tsx";
import {
  CommentsBar,
  designConversations,
  designFilterActive,
  designFilterShown,
  designThreadText,
  designWaitingCount,
  type CommentPlaces,
  type DesignCommentsFilterState,
} from "./design-comments.tsx";
import {
  designThreadsMatching,
  filtersFor,
  noDesignCommentsFilter,
  type DesignCommentsFilter,
} from "./design-comment-filter.ts";
import { DraftCard, NoteCard, ThreadCard } from "./thread-card.tsx";
import { DriveGate } from "./drive-gate.tsx";
import { VersionFrames, versionsOfFrame } from "./version-frames.tsx";
import { useEditInPolen } from "./edit-in-polen.tsx";
import {
  ArtifactView,
  DrivePresentation,
  artifactPreviewMode,
  changeKinds,
  hasPreviewTab,
  type ArtifactTab,
} from "./artifact-preview.tsx";
import { CopyComparePanel, CopyNotice, usePendingCopy, type PendingCopy } from "./copy-notice.tsx";
import { RoomModelWork, RoomOfflineNotice, RoomPresence, RoomReconnecting, useDocumentRoom } from "./document-room.tsx";
import { AudienceChip, MoreMenu, OriginChip, type MoreRow } from "./file-bar.tsx";
import { DriveInstallButton } from "./drive-install.tsx";
import { PinButton, usePinActions } from "./pin-parts.tsx";
import { useRecordOpen } from "./shortcuts.ts";
import { offlineViewer } from "./offline.tsx";
import type { PagePassageMark, PagePassages, PagePieceMark } from "./page-passages.ts";
import { PassagePins, SelectionComment, usePassagePins, type PassageMark } from "./passages.tsx";
import { DriveShareDialog } from "./share-dialog.tsx";
import { attachmentMediaKind, baseMime } from "./media-preview.ts";
import { ArtifactLoading, DriveItemLoading, ItemContentLoading } from "./item-skeleton.tsx";
import { knownArtifactKind, rememberArtifactKind } from "./known-artifact-kind.ts";
import { useSettledVersion } from "./warm-version.ts";
import { ScreensItemView } from "./screens-view.tsx";
import { accessKey, kindLabel, ownerLabel } from "./drive-list.tsx";
import {
  PageOldVersionBar,
  PagePresentation,
  PageTabs,
  PageTrail,
  PageView,
  firstPageTab,
  pageEntry,
  pageHasContext,
  pagePresentable,
  pageSelectionFromQuery,
  type PageSelection,
} from "./page-view.tsx";
import { StatusControl, StatusHistory, statusName } from "./status.tsx";
import { driveItemIdOfLink, shareableFrameUrl } from "./share-link.ts";
import { useCompanyAccount } from "../welcome/account.ts";
import { useMyPicture } from "../../components/company-person-avatar.tsx";
import { driveHomePath } from "../files/places.ts";
import { SelectMenu } from "../../components/select-menu.tsx";
import { SettingSwitch } from "../../components/setting-row.tsx";

type ConversationManifest = Extract<DriveManifest, { kind: "conversation" }>;
type PageManifest = Extract<DriveManifest, { kind: "page" }>;
export type PageTrailState = {
  manifest: PageManifest;
  selection: PageSelection;
  onSelect: (selection: PageSelection) => void;
};
type FileManifest = Extract<DriveManifest, { kind: "file" }>;
type PageHost = { item: DriveItem; back: { to: string; label: string }; page: PageTrailState };

const noFrameNames: ReadonlyMap<string, string> = new Map();

export const requestRoleLabel: Record<DriveRole, MessageKey> = {
  viewer: "drive.share.role.viewer",
  commenter: "drive.share.role.commenter",
  editor: "drive.share.role.editor",
};

const maxTextPreviewBytes = 1024 * 1024;

function cellTargetKey(target: DriveCellAnchor | null): string | null {
  return target ? `${target.sheet}!${target.range}` : null;
}

function boardTargetKey(target: DriveBoardAnchor | null): string | null {
  return target ? target.piece : null;
}

function slideTargetKey(target: DriveSlideAnchor | null): string | null {
  return target ? `${target.slide}:${target.piece?.id ?? ""}` : null;
}

const noContent: DriveBlobRef = { sha256: "0".repeat(64), size: 0, mediaType: "application/json", name: "none" };

export type OpenFrame = { frameId: string; number: number; name: string; chosenIn: number; version: number };

export type FrameScope = { id: string | null; name: string };

export function filePreview(file: DriveBlobRef): "image" | "video" | "markdown" | "text" | null {
  const media = attachmentMediaKind(file);
  if (media === "image" || media === "video") return media;
  if (file.size > maxTextPreviewBytes) return null;
  if (file.mediaType === "text/markdown") return "markdown";
  if (file.mediaType.startsWith("text/") || file.mediaType === "application/json") return "text";
  return null;
}

export function contentOf(manifest: DriveManifest | undefined): DriveBlobRef | null {
  if (manifest?.kind === "artifact") return manifest.content;
  if (manifest?.kind === "file") return manifest.blob;
  return null;
}
export type Continuing = ReturnType<typeof useContinue>;
type Translate = ReturnType<typeof useI18n>["t"];

export const roleTag = (item: DriveItem): MessageKey => {
  if (item.access.owner) return "drive.item.role.owner";
  if (item.kind === "conversation") return "drive.item.role.readOnly";
  if (item.access.role === "editor") return "drive.item.role.editor";
  if (item.access.role === "commenter") return "drive.item.role.commenter";
  return "drive.item.role.viewer";
};

const continueFailure = (code: string): MessageKey => {
  if (code === "not_continuable") return "drive.item.continueNotChat";
  if (code === "too_large") return "drive.item.continueTooLarge";
  return "drive.item.continueFailed";
};

function useContinue(item: DriveItem) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const start = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const { conversationId } = await driveApi.continueChat(item.id);
      void client.invalidateQueries({ queryKey: ["conversations"] });
      navigate(`/c/${conversationId}`);
    } catch (error) {
      setFailure(continueFailure(error instanceof ApiError ? error.code : "unknown"));
      setBusy(false);
    }
  };
  return { start: () => void start(), busy, failure };
}

function useDownload(itemId: string) {
  const [failed, setFailed] = useState(false);
  const download = async (ref: DriveBlobRef) => {
    setFailed(false);
    try {
      await downloadDriveFile(itemId, ref);
    } catch {
      setFailed(true);
    }
  };
  return { download: (ref: DriveBlobRef) => void download(ref), failed };
}

function DownloadFailed() {
  const { t } = useI18n();
  return (
    <p className="help err" role="alert">
      <WarningCircleIcon size={14} />
      {t("drive.item.downloadFailed")}
    </p>
  );
}

function AttachmentButton({
  file,
  onOpen,
  loading = false,
}: {
  file: DriveBlobRef;
  onOpen: (file: DriveBlobRef) => void;
  loading?: boolean;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="att drive-att"
      aria-busy={loading || undefined}
      title={t("drive.item.downloadFile", { name: file.name })}
      onClick={() => onOpen(file)}
    >
      {loading ? <CircleNotchIcon size={18} className="spin" /> : <FileIcon size={18} />}
      <span className="name">{file.name}</span>
      <span className="meta num">{formatBytes(file.size)}</span>
    </button>
  );
}

export function useDriveMediaUrl(itemId: string, file: DriveBlobRef, enabled: boolean) {
  const blob = useDriveFileBlob(itemId, file, enabled);
  const [url, setUrl] = useState<string | null>(null);
  const mime = baseMime(file.mediaType) || "application/octet-stream";
  useEffect(() => {
    if (!enabled || !blob.data) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(new Blob([blob.data], { type: mime }));
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [enabled, blob.data, mime]);
  return { url, isLoading: blob.isLoading, error: blob.error, refetch: blob.refetch };
}

function ConversationAttachment({
  itemId,
  file,
  onOpen,
}: {
  itemId: string;
  file: DriveBlobRef;
  onOpen: (file: DriveBlobRef) => void;
}) {
  const { t } = useI18n();
  const kind = attachmentMediaKind(file);
  const slotRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(() => kind === "file" || typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (visible) return;
    const target = slotRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [visible]);
  const media = useDriveMediaUrl(itemId, file, kind !== "file" && visible);
  if (kind === "file" || media.error) {
    return <AttachmentButton file={file} onOpen={onOpen} />;
  }
  if (!visible || !media.url) {
    return (
      <div ref={slotRef} className="drive-chat-media-slot">
        <AttachmentButton file={file} onOpen={onOpen} loading={visible && media.isLoading} />
      </div>
    );
  }
  return (
    <figure className="drive-chat-media">
      {kind === "image" ? (
        <img className="drive-chat-image" src={media.url} alt={file.name} loading="lazy" />
      ) : (
        <video
          className="drive-chat-video"
          src={media.url}
          controls
          playsInline
          preload="metadata"
          aria-label={t("drive.item.videoLabel", { name: file.name })}
        />
      )}
      <figcaption className="drive-chat-media-bar">
        <span className="drive-chat-media-name" title={file.name}>
          {file.name}
        </span>
        <span className="meta num">{formatBytes(file.size)}</span>
        <button
          type="button"
          className="ib drive-chat-media-download"
          aria-label={t("drive.item.downloadFile", { name: file.name })}
          title={t("drive.item.downloadFile", { name: file.name })}
          onClick={() => onOpen(file)}
        >
          <DownloadSimpleIcon size={14} />
        </button>
      </figcaption>
    </figure>
  );
}

type Passages = {
  marks: readonly PassageMark[];
  focused: string | null;
  onFocus: (commentId: string) => void;
  onComment: ((anchor: DriveCommentAnchor) => void) | null;
  onOpenComments: () => void;
};

function ConversationView({
  item,
  manifest,
  localChatId,
  proceed,
  passages,
  footed,
}: {
  item: DriveItem;
  manifest: ConversationManifest;
  localChatId: string | null;
  proceed: Continuing;
  passages: Passages;
  footed: boolean;
}) {
  const { t } = useI18n();
  const files = useDownload(item.id);
  const chat = useRef<HTMLDivElement>(null);
  const pins = usePassagePins(chat, passages.marks, passages.focused);
  return (
    <>
      <div className="scroll">
        <div className="col drive-chat" ref={chat}>
          <p className="drive-ribbon">
            <HardDrivesIcon size={16} aria-hidden="true" />
            <span>
              {t(item.access.owner ? "drive.item.chatYours" : "drive.item.chatShared", {
                version: item.currentVersion,
              })}
            </span>
          </p>
          {manifest.messages.length === 0 ? <p className="sub2 drive-chat-empty">{t("drive.item.chatEmpty")}</p> : null}
          {manifest.messages.map((message) =>
            message.role === "user" ? (
              <div key={message.id} className="msg-u" data-drive-message={message.id}>
                <div className="stack">
                  {message.attachments.map((file) => (
                    <ConversationAttachment key={file.sha256} itemId={item.id} file={file} onOpen={files.download} />
                  ))}
                  {message.text.trim() ? <div className="bubble">{message.text}</div> : null}
                </div>
              </div>
            ) : (
              <div key={message.id} className="msg-a" data-drive-message={message.id}>
                {message.text.trim() ? <Markdown text={message.text} /> : null}
                {message.attachments.map((file) => (
                  <ConversationAttachment key={file.sha256} itemId={item.id} file={file} onOpen={files.download} />
                ))}
                {message.model ? (
                  <div className="acts">
                    <span className="meta">{message.model}</span>
                  </div>
                ) : null}
              </div>
            ),
          )}
          <PassagePins pins={pins} focused={passages.focused} onFocus={passages.onFocus} />
          {passages.onComment ? <SelectionComment container={chat} onComment={passages.onComment} /> : null}
          {!footed && files.failed ? <DownloadFailed /> : null}
        </div>
      </div>
      {item.offlineCopyOf || !footed ? null : (
        <div className="drive-readonly-wrap">
          <div className="col">
            {files.failed ? <DownloadFailed /> : null}
            {proceed.failure ? (
              <p className="help err" role="alert">
                <WarningCircleIcon size={14} />
                {t(proceed.failure)}
              </p>
            ) : null}
            <div className="drive-readonly">
              <LockSimpleIcon size={17} aria-hidden="true" className="muted" />
              <p>
                {t(
                  localChatId
                    ? "drive.item.ownerHelp"
                    : item.access.owner
                      ? "drive.item.ownerElsewhere"
                      : "drive.item.readOnlyHelp",
                )}
              </p>
              <button type="button" className="btn sm drive-comments-toggle" onClick={passages.onOpenComments}>
                <ChatCenteredTextIcon size={15} />
                {t("drive.comments.open")}
              </button>
              {localChatId ? (
                <Link to={`/c/${localChatId}`} className="btn sm">
                  {t("drive.item.openChat")}
                </Link>
              ) : (
                <button type="button" className="btn sm" disabled={proceed.busy} onClick={proceed.start}>
                  <ArrowBendUpRightIcon size={15} />
                  {t("drive.item.continueShort")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function FilesView({ item, manifest }: { item: DriveItem; manifest: DriveManifest }) {
  const { t } = useI18n();
  const files = useDownload(item.id);
  const refs = driveBlobRefs(manifest);
  return (
    <div className="scroll drive-files-stage">
      <div className="work-page drive-files">
        {refs.length === 0 ? (
          <p className="sub2">{t("drive.item.noFiles")}</p>
        ) : (
          <ul className="drive-file-list">
            {refs.map((file) => (
              <li key={file.sha256} className="drive-file">
                <span className="drive-kind file" aria-hidden="true">
                  <FileIcon size={16} />
                </span>
                <span className="drive-file-text">
                  <span className="drive-file-name" title={file.name}>
                    {file.name}
                  </span>
                  <span className="sub2 num">
                    {file.mediaType} · {formatBytes(file.size)}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn sm"
                  aria-label={t("drive.item.downloadFile", { name: file.name })}
                  onClick={() => files.download(file)}
                >
                  <DownloadSimpleIcon size={15} />
                  <span className="top-label">{t("drive.item.download")}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {files.failed ? <DownloadFailed /> : null}
      </div>
    </div>
  );
}

function ImagePreview({ item, file }: { item: DriveItem; file: DriveBlobRef }) {
  const media = useDriveMediaUrl(item.id, file, true);
  if (media.isLoading) return <ArtifactLoading kind={null} />;
  if (media.error) return <ErrorState error={media.error} onRetry={() => void media.refetch()} />;
  return (
    <div className="artifact-stage">
      {media.url ? <img className="artifact-image" src={media.url} alt={file.name} /> : null}
    </div>
  );
}

function FilmPreview({ item, file, comments }: { item: DriveItem; file: DriveBlobRef; comments: FilmComments | null }) {
  const media = useDriveMediaUrl(item.id, file, true);
  if (media.isLoading) return <ArtifactLoading kind={null} />;
  if (media.error) return <ErrorState error={media.error} onRetry={() => void media.refetch()} />;
  return media.url ? <Film key={media.url} url={media.url} name={file.name} comments={comments} /> : null;
}

function TextPreview({ item, file, markdown }: { item: DriveItem; file: DriveBlobRef; markdown: boolean }) {
  const theme = useAppliedThemeName();
  const text = useDriveFileText(item.id, file, true);
  if (text.isLoading) return <ArtifactLoading kind={null} />;
  if (text.error || text.data === undefined) {
    return <ErrorState error={text.error} onRetry={() => void text.refetch()} />;
  }
  if (markdown) {
    return (
      <div className="artifact-doc">
        <Markdown text={text.data} />
      </div>
    );
  }
  return (
    <CodeView code={text.data} lang={file.mediaType === "application/json" ? "json" : "text"} dark={theme === "dark"} />
  );
}

function FileView({
  item,
  manifest,
  filmComments,
}: {
  item: DriveItem;
  manifest: FileManifest;
  filmComments: FilmComments | null;
}) {
  const preview = filePreview(manifest.blob);
  if (preview === "image") return <ImagePreview item={item} file={manifest.blob} />;
  if (preview === "video") return <FilmPreview item={item} file={manifest.blob} comments={filmComments} />;
  if (preview === "markdown" || preview === "text") {
    return <TextPreview item={item} file={manifest.blob} markdown={preview === "markdown"} />;
  }
  return <FilesView item={item} manifest={manifest} />;
}

export type SideTab = "versions" | "comments" | "about";

const sideTabLabel: Record<SideTab, MessageKey> = {
  versions: "drive.versions.tab",
  comments: "drive.comments.tab",
  about: "drive.item.about",
};

function versionTone(version: DriveVersionSummary, me: DriveMe): "ai" | "person" | "me" {
  if (version.madeBy?.type === "ai") return "ai";
  return version.author?.id === me.id ? "me" : "person";
}

export function versionAuthor(version: DriveVersionSummary, me: DriveMe, t: Translate): string {
  const tone = versionTone(version, me);
  if (tone === "ai") return brand.name;
  if (tone === "me") return t("drive.owner.you");
  return version.author ? (version.author.name ?? version.author.email) : t("drive.owner.someone");
}

export function versionsInScope(
  versions: readonly DriveVersionSummary[],
  scope: FrameScope,
  t: Translate,
): { listed: readonly DriveVersionSummary[]; note: string } {
  if (!scope.id) return { listed: [], note: t("drive.versions.pickFrame") };
  const listed = versionsOfFrame(versions, scope.id);
  return {
    listed,
    note: t(listed.length === 0 ? "drive.versions.noFrameVersions" : "drive.versions.frameVersions", {
      name: scope.name,
    }),
  };
}

function VersionList({
  item,
  me,
  viewing,
  onView,
  openFrame,
  onViewFrame,
  frameScope,
  editingLive,
}: {
  item: DriveItem;
  me: DriveMe;
  viewing: number;
  onView: (number: number) => void;
  openFrame: OpenFrame | null;
  onViewFrame: (version: number, frame: DesignFrameChange) => void;
  frameScope: FrameScope | null;
  editingLive: boolean;
}) {
  const { t, relativeTime } = useI18n();
  const versions = useDriveVersions(item.id, item.currentVersion);
  const [onlyFrame, setOnlyFrame] = useState(false);
  if (versions.isLoading) return <Loading />;
  if (versions.error || !versions.data) {
    return (
      <p className="help err" role="alert">
        <WarningCircleIcon size={14} />
        {t("drive.versions.loadFailed")}
      </p>
    );
  }
  const explainEdit = !editingLive && item.kind === "artifact" && canDo(item.access, "write", item.kind);
  const scoped = frameScope !== null && onlyFrame ? versionsInScope(versions.data, frameScope, t) : null;
  return (
    <>
      {frameScope ? (
        <div className="seg drive-version-scope" role="radiogroup" aria-label={t("drive.versions.scope")}>
          <button
            type="button"
            role="radio"
            aria-checked={!onlyFrame}
            className={onlyFrame ? "" : "on"}
            onClick={() => setOnlyFrame(false)}
          >
            {t("drive.versions.scopeDesign")}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={onlyFrame}
            className={onlyFrame ? "on" : ""}
            onClick={() => setOnlyFrame(true)}
          >
            {t("drive.versions.scopeFrame")}
          </button>
        </div>
      ) : null}
      {scoped ? <p className="sub2 drive-version-scope-note">{scoped.note}</p> : null}
      <ul className="drive-version-list">
        {(scoped?.listed ?? versions.data).map((version) => {
          const tone = versionTone(version, me);
          const current = version.number === item.currentVersion;
          const author = versionAuthor(version, me, t);
          return (
            <li key={version.number}>
              <button
                type="button"
                className={`drive-version${version.number === viewing ? " on" : ""}`}
                aria-current={version.number === viewing ? "true" : undefined}
                onClick={() => onView(version.number)}
              >
                <span className={`drive-version-badge ${tone}${current ? " current" : ""}`} aria-hidden="true">
                  {`v${version.number}`}
                </span>
                <span className="drive-version-text">
                  <span className="drive-version-title">
                    {relativeTime(version.createdAt)} · {author}
                  </span>
                  <span className="sub2 num">
                    {t("drive.versions.label", { number: version.number })}
                    {current ? ` · ${t("drive.versions.current")}` : ""}
                  </span>
                </span>
              </button>
              {version.frames && version.frames.length > 0 ? (
                <VersionFrames
                  number={version.number}
                  frames={version.frames}
                  openId={openFrame?.chosenIn === version.number ? openFrame.frameId : null}
                  onOpen={(frame) => onViewFrame(version.number, frame)}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      {explainEdit ? (
        <p className="sub2 drive-edit-explainer">
          <b>{t("drive.edit.explainerLead")}</b> {t("drive.edit.explainer", { number: item.currentVersion + 1 })}
        </p>
      ) : null}
    </>
  );
}

export function aboutRows(
  item: DriveItem,
  me: DriveMe,
  { t, relativeTime }: Pick<ReturnType<typeof useI18n>, "t" | "relativeTime">,
): [MessageKey, string][] {
  return [
    ["drive.item.type", t(kindLabel[item.kind])],
    ...(item.status ? ([["drive.status.label", t(statusName[item.status])]] as [MessageKey, string][]) : []),
    ["drive.column.owner", ownerLabel(item, me, t)],
    ["drive.column.access", t(accessKey(item))],
    ["drive.item.version", String(item.currentVersion)],
    ["drive.column.modified", relativeTime(item.updatedAt)],
    ["drive.item.created", relativeTime(item.createdAt)],
  ];
}

function About({ item, me }: { item: DriveItem; me: DriveMe }) {
  const words = useI18n();
  const { t } = words;
  const rows = aboutRows(item, me, words);
  return (
    <>
      <dl className="drive-about">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{t(label)}</dt>
            <dd className="num">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="sub2 drive-about-note">
        <ShieldCheckIcon size={15} aria-hidden="true" />
        <span>{t("drive.item.companyOnly")}</span>
      </p>
      <StatusHistory item={item} me={me} />
    </>
  );
}

function SidePanel({
  item,
  me,
  viewing,
  onView,
  offline,
  tab,
  onClose,
  focus,
  page,
  editingLive,
  narrow,
  openFrame,
  onViewFrame,
  frameScope,
  designFiltering,
}: {
  item: DriveItem;
  me: DriveMe;
  viewing: number;
  onView: (number: number) => void;
  designFiltering: DesignCommentsFilterState;
  openFrame: OpenFrame | null;
  onViewFrame: (version: number, frame: DesignFrameChange) => void;
  frameScope: FrameScope | null;
  editingLive: boolean;
  narrow: boolean;
  offline: boolean;
  tab: SideTab;
  onClose: () => void;
  focus: CommentsFocus;
  page: PageTrailState | null;
}) {
  const { t } = useI18n();
  const shown: SideTab = offline ? "about" : tab;
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [onClose]);
  return (
    <aside
      className={`drive-item-side${(narrow && shown !== "about") || shown === "comments" ? " narrow" : ""}${shown === "comments" ? " comments" : ""}`}
      aria-label={t(sideTabLabel[shown])}
    >
      {shown === "comments" ? null : (
        <div className="drive-side-head">
          <h2 className="drive-side-title">{t(sideTabLabel[shown])}</h2>
          <button
            type="button"
            className="ib drive-side-close"
            aria-label={t("drive.comments.close")}
            onClick={onClose}
          >
            <XIcon size={18} weight="bold" />
          </button>
        </div>
      )}
      {shown === "versions" ? (
        page ? (
          <PageTrail item={item} me={me} manifest={page.manifest} selection={page.selection} onSelect={page.onSelect} />
        ) : (
          <VersionList
            item={item}
            me={me}
            viewing={viewing}
            onView={onView}
            openFrame={openFrame}
            onViewFrame={onViewFrame}
            frameScope={frameScope}
            editingLive={editingLive}
          />
        )
      ) : shown === "comments" ? (
        <CommentsBar
          item={item}
          me={me}
          places={placesOf(focus)}
          focus={focus}
          filtering={designFiltering}
          onClose={onClose}
        />
      ) : (
        <About item={item} me={me} />
      )}
    </aside>
  );
}

export function useRestoreVersion(item: DriveItem, number: number, onRestored: () => void) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const allowed = canDo(item.access, "write", item.kind) && (item.kind === "artifact" || item.kind === "file");
  const restore = async (): Promise<boolean> => {
    setBusy(true);
    setFailure(null);
    try {
      const updated = await driveApi.restore(item.id, number, item.currentVersion);
      client.setQueryData(driveKeys.item(item.id), updated);
      void client.invalidateQueries({ queryKey: driveKeys.versions(item.id) });
      onRestored();
      return true;
    } catch (error) {
      const conflict = error instanceof ApiError && error.code === "version_conflict";
      setFailure(conflict ? "drive.versions.restoreConflict" : "drive.versions.restoreFailed");
      if (conflict) void client.invalidateQueries({ queryKey: driveKeys.item(item.id) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { allowed, busy, failure, restore };
}

function OldVersionBar({
  item,
  number,
  frame,
  onRestoreFrame,
  onBack,
}: {
  item: DriveItem;
  number: number;
  frame: OpenFrame | null;
  onRestoreFrame: (() => void) | null;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const { allowed: canRestore, busy, failure, restore } = useRestoreVersion(item, number, onBack);
  return (
    <div className="drive-old-version" role="status">
      <ClockCounterClockwiseIcon size={16} aria-hidden="true" />
      <span className="drive-old-version-text">
        {frame ? (
          <span>{t("drive.versions.viewingFrame", { number: frame.number, name: frame.name, version: number })}</span>
        ) : (
          <span>{t("drive.versions.viewing", { number })}</span>
        )}
        {frame && onRestoreFrame ? <span className="sub2">{t("drive.versions.restoreFrameHelp")}</span> : null}
        {!frame && canRestore ? <span className="sub2">{t("drive.versions.restoreHelp")}</span> : null}
        {failure ? <span className="help err">{t(failure)}</span> : null}
      </span>
      <button type="button" className="btn sm g" onClick={onBack}>
        {t("drive.versions.backToCurrent")}
      </button>
      {frame ? (
        onRestoreFrame ? (
          <button type="button" className="btn sm" onClick={onRestoreFrame}>
            {t("drive.versions.restoreFrame")}
          </button>
        ) : null
      ) : canRestore ? (
        <button type="button" className="btn sm" disabled={busy} onClick={() => void restore()}>
          {t("drive.versions.restore")}
        </button>
      ) : null}
    </div>
  );
}

type Switch = { on: boolean; onToggle: () => void };

export type ItemParts = {
  item: DriveItem;
  shell: DriveItem;
  me: DriveMe;
  back: string;
  keptAt: string | null;
  manifest: DriveManifest | undefined;
  failure: { error: unknown; onRetry: () => Promise<{ isError: boolean }> } | null;
  content: ReactNode;
  tabs: PageTrailState | null;
  page: PageTrailState | null;
  side: SideTab | null;
  onSide: (tab: SideTab | null) => void;
  room: ReturnType<typeof useDocumentRoom>;
  versions: {
    shown: number;
    live: boolean;
    openFrame: OpenFrame | null;
    pressedFrame: OpenFrame | null;
    scope: FrameScope | null;
    restoreFrameFailed: boolean;
    onRestoreFrame: (() => void) | null;
    onView: (version: number | null) => void;
    onViewFrame: (version: number, frame: DesignFrameChange) => void;
  };
  changes: Switch | null;
  code: Switch | null;
  find: (() => void) | null;
  outline: (() => void) | null;
  editing: ReturnType<typeof useEditInPolen>;
  proceed: Continuing;
  localChatId: string | null;
  comments: {
    open: number;
    waiting: number;
    onWaiting: () => void;
    focus: CommentsFocus;
    filtering: DesignCommentsFilterState;
  };
  isVideo: boolean;
  onPresent: ((from?: string) => void) | null;
  asksToShare: boolean;
  copy: PendingCopy | null;
  presentation: ReactNode;
};

export function placesOf(focus: CommentsFocus): CommentPlaces {
  return {
    design: focus.frameNames != null,
    frameNames: focus.frameNames ?? noFrameNames,
    liveRows: focus.liveRows ?? null,
    liveBlocks: focus.liveBlocks ?? null,
    liveSlides: focus.liveSlides ?? null,
    liveBoardPieces: focus.liveBoardPieces ?? null,
    liveSheets: focus.liveSheets ?? null,
    liveScenes: focus.liveScenes ?? null,
  };
}

export function ItemView({
  item,
  me,
  side,
  onSide,
  host = null,
  Frame,
}: {
  item: DriveItem;
  me: DriveMe;
  side: SideTab | null;
  onSide: (tab: SideTab | null) => void;
  host?: PageHost | null;
  Frame?: ComponentType<ItemParts>;
}) {
  const { t, relativeTime, number, plural } = useI18n();
  const myPicture = useMyPicture();
  const sheet = side !== null;
  const sideTab: SideTab = side ?? "versions";
  const [viewing, setViewing] = useState<number | null>(null);
  const [openFrame, setOpenFrame] = useState<OpenFrame | null>(null);
  const [restoringFrame, setRestoringFrame] = useState<DesignFrame | null>(null);
  const [frameRestoreFailed, setFrameRestoreFailed] = useState(false);
  const [selectedFrame, setSelectedFrame] = useState<string | null>(null);
  const viewVersion = (number: number | null) => {
    setOpenFrame(null);
    setViewing(number);
  };
  const viewFrame = (version: number, frame: DesignFrameChange) => {
    const shownIn = frame.change === "removed" ? version - 1 : version;
    setFrameRestoreFailed(false);
    setOpenFrame({ frameId: frame.id, number: frame.number, name: frame.name, chosenIn: version, version: shownIn });
    setViewing(shownIn);
  };
  const [presenting, setPresenting] = useState<{ from: string | null } | null>(null);
  const [showChanges, setShowChanges] = useState(false);
  const [liveFrom, setLiveFrom] = useState<number | null>(null);
  const settled = useSettledVersion(item.id, item.currentVersion);
  const latest = liveFrom ?? settled;
  const showingLive = viewing === null || viewing >= item.currentVersion;
  const shown = viewing !== null && viewing < item.currentVersion ? viewing : latest;
  const version = useDriveVersion(item.id, shown);
  const links = useDriveLinks(item.kind === "conversation");
  const parent = useDriveItem(item.parentId ?? undefined);
  const proceed = useContinue(item);
  const editing = useEditInPolen(item);
  const files = useDownload(item.id);
  const [tab, setTab] = useState<ArtifactTab>("preview");
  const [query] = useSearchParams();
  const [pageChoice, setPageChoice] = useState<PageSelection | null>(() =>
    pageSelectionFromQuery(query.get("tab"), query.get("v")),
  );
  const [share, setShare] = useState(() => ({
    open: query.get("share") === "requests" && canDo(item.access, "share", item.kind),
    session: 0,
  }));
  const [comparing, setComparing] = useState(false);
  const localChatId =
    links.data?.find((link) => link.kind === "conversation" && link.itemId === item.id)?.localId ?? null;
  const back =
    item.parentId && !parent.error
      ? { to: `/drive/f/${item.parentId}`, label: parent.data?.title ?? "…" }
      : { to: driveHomePath, label: t("files.title") };
  const manifest = version.data?.manifest;
  const pins = usePinActions();
  const pageManifest = manifest?.kind === "page" ? manifest : null;
  const page: PageTrailState | null = pageManifest
    ? {
        manifest: pageManifest,
        selection: pageChoice ?? { tab: firstPageTab(pageManifest), entry: null },
        onSelect: setPageChoice,
      }
    : null;
  const linkTab = page?.selection.tab;
  const linkEntry =
    page && linkTab && drivePageLinkTabs.includes(linkTab) ? pageEntry(page.manifest, page.selection) : null;
  const pageLink = linkEntry?.content.type === "link" ? linkEntry.content.url : null;
  const linkedHere = pageLink ? driveItemIdOfLink(pageLink, undefined, window.location.origin) : null;
  const account = useCompanyAccount(pageLink !== null && linkedHere === null);
  const linkedId = linkedHere ?? (pageLink ? driveItemIdOfLink(pageLink, account.data, window.location.origin) : null);
  const linked = useDriveItem(linkedId !== null && linkedId !== item.id ? linkedId : undefined);
  const linkedArtifact = linked.data?.kind === "artifact" ? linked.data : null;
  const linkedVersion = useDriveVersion(linkedArtifact?.id ?? "", linkedArtifact?.currentVersion ?? 0);
  const linkedManifest = linkedVersion.data?.manifest;
  const hostedKind = linkTab === "document" ? "document" : "design";
  const linkedHosted =
    linkedManifest?.kind === "artifact" && linkedManifest.artifactKind === hostedKind ? linkedArtifact : null;
  const linkWaiting =
    pageLink !== null &&
    (account.isLoading ||
      (linkedId !== null && linked.isLoading) ||
      (linkedArtifact !== null && linkedVersion.isLoading));
  const firstPageKind = page && pageChoice === null && !linkWaiting ? (linkedHosted ? hostedKind : "html") : null;
  const shownArtifactKind = manifest?.kind === "artifact" ? manifest.artifactKind : firstPageKind;
  useEffect(() => {
    if (shownArtifactKind) rememberArtifactKind(item.id, shownArtifactKind);
  }, [item.id, shownArtifactKind]);
  const pageTrail = host?.page ?? page;
  const shell = host?.item ?? item;
  const crumbBack = host?.back ?? back;
  const keptAt = item.offlineCopyOf ?? null;
  const [passage, setPassage] = useState<PassageTarget | null>(null);
  const passageRef = useRef(passage);
  passageRef.current = passage;
  const [focused, setFocused] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const comments = useDriveComments(item.id, keptAt === null);
  const canComment = comments.data?.canComment ?? canDo(item.access, "comment", item.kind);
  const threads = useMemo(() => threadsOf(comments.data?.comments ?? []), [comments.data]);
  const [designFilter, setDesignFilter] = useState<DesignCommentsFilter>(noDesignCommentsFilter);
  const designFiltering: DesignCommentsFilterState = { filter: designFilter, onFilter: setDesignFilter };
  if (side !== "comments" && designFilter !== noDesignCommentsFilter) setDesignFilter(noDesignCommentsFilter);
  const marks = useMemo<PassageMark[]>(
    () =>
      threads.flatMap((thread) =>
        thread.pin !== null && thread.comment.anchor
          ? [{ commentId: thread.comment.id, pin: thread.pin, anchor: thread.comment.anchor }]
          : [],
      ),
    [threads],
  );
  const pageMarks = useMemo<PagePassageMark[]>(
    () =>
      threads.flatMap((thread) =>
        thread.pin !== null && thread.comment.page
          ? [{ commentId: thread.comment.id, pin: thread.pin, page: thread.comment.page }]
          : [],
      ),
    [threads],
  );
  const pagePieces = useMemo<PagePieceMark[]>(
    () =>
      threads.flatMap((thread) =>
        thread.pin !== null && thread.comment.pagePiece
          ? [{ commentId: thread.comment.id, pin: thread.pin, piece: thread.comment.pagePiece }]
          : [],
      ),
    [threads],
  );
  const openComments = () => {
    setComparing(false);
    onSide("comments");
  };
  const toggleSide = (next: SideTab) => {
    setComparing(false);
    onSide(side === next ? null : next);
  };
  const showComment = (commentId: string) => {
    if (frameDraft) setPassage(null);
    setFocused(commentId);
    setFocusRequest((request) => request + 1);
    const tab =
      pageMarks.find((mark) => mark.commentId === commentId)?.page.tab ??
      pagePieces.find((mark) => mark.commentId === commentId)?.piece.tab;
    if (page && tab && tab !== page.selection.tab && drivePageTrail(page.manifest, tab).length > 0) {
      page.onSelect({ tab, entry: null });
    }
  };
  const focusComment = (commentId: string) => {
    showComment(commentId);
    openComments();
  };
  const [frameDraft, setFrameDraft] = useState(false);
  const commentOn = (target: PassageTarget) => {
    setPassage(target);
    setFocused(null);
    setFrameDraft(false);
    openComments();
    requestAnimationFrame(() => composerRef.current?.focus());
  };
  const draftOnFrame = (anchor: DriveFrameAnchor) => {
    setPassage({ frame: anchor });
    setFocused(null);
    setFrameDraft(true);
  };
  const commenting = keptAt === null && canComment;
  const [liveRows, setLiveRows] = useState<ReadonlySet<string> | null>(null);
  const keepLiveRows = useCallback((live: ReadonlySet<string>) => setLiveRows(live), []);
  const [frameNames, setFrameNames] = useState<ReadonlyMap<string, string> | null>(null);
  const keepFrameNames = useCallback(
    (names: ReadonlyMap<string, string>) =>
      setFrameNames((current) => (sameFrameNames(current, names) ? current : names)),
    [],
  );
  const isDesign = keptAt === null && manifest?.kind === "artifact" && manifest.artifactKind === "design";
  const linkAccount = useCompanyAccount(isDesign);
  const linkedFrame = query.get("frame");
  const frameLinks = useMemo<FrameLinks | null>(
    () =>
      isDesign
        ? {
            urlOf: (frameId) => shareableFrameUrl(item, frameId, linkAccount.data, window.location.origin),
            opened: linkedFrame,
          }
        : null,
    [isDesign, item, linkAccount.data, linkedFrame],
  );
  const oldFrameWanted = isDesign && openFrame !== null && !showingLive;
  const oldFrameSource = useDriveFileText(
    item.id,
    oldFrameWanted && manifest?.kind === "artifact" ? manifest.content : noContent,
    oldFrameWanted,
  );
  const oldFrame = oldFrameWanted && openFrame ? oldDesignFrame(oldFrameSource.data, openFrame.frameId) : null;
  const restoreFrame =
    oldFrame && canDo(item.access, "write", item.kind)
      ? () => {
          setRestoringFrame(oldFrame);
          setFrameRestoreFailed(false);
          setOpenFrame((open) => open && { ...open, version: item.currentVersion });
          setViewing(null);
        }
      : null;
  const scopeFrameId = openFrame?.frameId ?? selectedFrame;
  const frameScope: FrameScope | null = isDesign
    ? {
        id: scopeFrameId,
        name:
          (scopeFrameId ? frameNames?.get(scopeFrameId) : undefined) ??
          (openFrame?.frameId === scopeFrameId ? openFrame?.name : undefined) ??
          "",
      }
    : null;
  const pressedFrame =
    openFrame && (showingLive ? openFrame.chosenIn >= item.currentVersion : openFrame.version === shown)
      ? openFrame
      : null;
  const versionFrame = useMemo<VersionFrame | null>(
    () => (openFrame ? { frameId: openFrame.frameId, version: openFrame.version, old: !showingLive } : null),
    [openFrame, showingLive],
  );
  const counts = useMemo(() => rowCounts(comments.data?.comments ?? []), [comments.data]);
  const focusedThreadRow = threads.find((thread) => thread.comment.id === focused)?.comment.row ?? null;
  const passageRow = passage && "row" in passage ? passage.row : null;
  const focusedRow = passageRow ?? focusedThreadRow;
  const rowComments: RowComments | null =
    keptAt === null && manifest?.kind === "artifact" && manifest.artifactKind === "document"
      ? {
          counts,
          focused: focusedRow ? rowKeyOf(focusedRow) : null,
          focusRequest,
          canComment: commenting,
          onOpen: (row: RowAnchor) => commentOn({ row }),
          onRows: keepLiveRows,
        }
      : null;
  const [liveBlocks, setLiveBlocks] = useState<ReadonlyMap<string, string> | null>(null);
  const keepLiveBlocks = useCallback((live: ReadonlyMap<string, string>) => setLiveBlocks(live), []);
  const blockMarks = useMemo<BlockMark[]>(
    () =>
      threads.flatMap((thread) =>
        thread.comment.block && !thread.comment.deleted && (!thread.comment.resolved || thread.comment.id === focused)
          ? [{ commentId: thread.comment.id, anchor: thread.comment.block }]
          : [],
      ),
    [threads, focused],
  );
  const commentBlockCounts = useMemo(() => blockCounts(comments.data?.comments ?? []), [comments.data]);
  const pendingBlock = passage && "block" in passage ? passage.block : null;
  const blockComments: BlockComments | null = rowComments
    ? {
        marks: blockMarks,
        counts: commentBlockCounts,
        focused,
        pending: pendingBlock,
        focusRequest,
        canComment: commenting,
        onComment: (block) => commentOn({ block }),
        onFocusBlock: (block) => {
          const first = blockMarks.find((mark) => mark.anchor.block === block);
          if (first) focusComment(first.commentId);
        },
        onBlocks: keepLiveBlocks,
      }
    : null;
  const phone = usePhoneWidth();
  const isVideo = manifest?.kind === "artifact" && manifest.artifactKind === "video";
  const [liveScenes, setLiveScenes] = useState<ReadonlyMap<string, number> | null>(null);
  const keepLiveScenes = useCallback((starts: ReadonlyMap<string, number>) => setLiveScenes(starts), []);
  const threadsOnVideo = useMemo(() => videoThreads(threads, focused), [threads, focused]);
  const threadsOnFilm = useMemo(() => filmThreads(threads, focused), [threads, focused]);
  const momentComments = {
    item,
    me,
    focused,
    focusRequest,
    canComment: commenting,
    cardHere: phone,
    onFocus: (commentId: string | null) => {
      if (commentId === null) setFocused(null);
      else if (phone) showComment(commentId);
      else focusComment(commentId);
    },
  };
  const videoComments: VideoComments | null =
    isVideo && keptAt === null ? { ...momentComments, threads: threadsOnVideo, onScenes: keepLiveScenes } : null;
  const filmComments: FilmComments | null = keptAt === null ? { ...momentComments, threads: threadsOnFilm } : null;
  const isPresentation =
    keptAt === null &&
    manifest?.kind === "artifact" &&
    (manifest.artifactKind === "presentation" || manifest.artifactKind === "deck");
  const [liveSlides, setLiveSlides] = useState<ReadonlyMap<string, LiveSlide> | null>(null);
  const keepLiveSlides = useCallback((live: ReadonlyMap<string, LiveSlide>) => setLiveSlides(live), []);
  const slideMarks = useMemo<SlideMark[]>(
    () =>
      threads.flatMap((thread) =>
        thread.comment.slide && !thread.comment.deleted && (!thread.comment.resolved || thread.comment.id === focused)
          ? [
              {
                commentId: thread.comment.id,
                anchor: thread.comment.slide,
                initials: thread.comment.author
                  ? initials(thread.comment.author.name ?? thread.comment.author.email)
                  : null,
              },
            ]
          : [],
      ),
    [threads, focused],
  );
  const [slideTarget, setSlideTarget] = useState<DriveSlideAnchor | null>(null);
  const keepSlideTarget = useCallback(
    (target: DriveSlideAnchor | null) =>
      setSlideTarget((current) => (JSON.stringify(current) === JSON.stringify(target) ? current : target)),
    [],
  );
  const [droppedSlideTarget, setDroppedSlideTarget] = useState<string | null>(null);
  const offeredSlide =
    isPresentation &&
    commenting &&
    focused === null &&
    slideTarget &&
    droppedSlideTarget !== slideTargetKey(slideTarget)
      ? slideTarget
      : null;
  const commentSlideCounts = useMemo(() => slideCounts(comments.data?.comments ?? []), [comments.data]);
  const pendingSlide = passage && "slide" in passage ? passage.slide : null;
  const slideComments: SlideComments | null = isPresentation
    ? {
        marks: slideMarks,
        counts: commentSlideCounts,
        focused,
        pending: pendingSlide,
        focusRequest,
        canComment: commenting,
        onTarget: keepSlideTarget,
        onSlides: keepLiveSlides,
      }
    : null;
  const isBoard = keptAt === null && manifest?.kind === "artifact" && manifest.artifactKind === "board";
  const [liveBoardPieces, setLiveBoardPieces] = useState<ReadonlyMap<string, DriveBoardPieceKind> | null>(null);
  const keepLiveBoardPieces = useCallback(
    (pieces: ReadonlyMap<string, DriveBoardPieceKind>) => setLiveBoardPieces(pieces),
    [],
  );
  const boardMarks = useMemo<BoardMark[]>(
    () =>
      threads.flatMap((thread) =>
        thread.comment.board && !thread.comment.deleted && (!thread.comment.resolved || thread.comment.id === focused)
          ? [
              {
                commentId: thread.comment.id,
                piece: thread.comment.board.piece,
                initials: thread.comment.author
                  ? initials(thread.comment.author.name ?? thread.comment.author.email)
                  : null,
              },
            ]
          : [],
      ),
    [threads, focused],
  );
  const [boardTarget, setBoardTarget] = useState<DriveBoardAnchor | null>(null);
  const keepBoardTarget = useCallback(
    (target: DriveBoardAnchor | null) =>
      setBoardTarget((current) => (JSON.stringify(current) === JSON.stringify(target) ? current : target)),
    [],
  );
  const [droppedBoardTarget, setDroppedBoardTarget] = useState<string | null>(null);
  const offeredBoard =
    isBoard && commenting && focused === null && boardTarget && droppedBoardTarget !== boardTargetKey(boardTarget)
      ? boardTarget
      : null;
  const boardComments: BoardComments | null = isBoard
    ? {
        marks: boardMarks,
        focused,
        focusRequest,
        canComment: commenting,
        onTarget: keepBoardTarget,
        onPieces: keepLiveBoardPieces,
        onOpen: focusComment,
      }
    : null;
  const isSpreadsheet = keptAt === null && manifest?.kind === "artifact" && manifest.artifactKind === "spreadsheet";
  const [liveSheets, setLiveSheets] = useState<ReadonlyMap<string, string> | null>(null);
  const keepLiveSheets = useCallback((sheets: ReadonlyMap<string, string>) => setLiveSheets(sheets), []);
  const cellMarks = useMemo<CellMark[]>(
    () =>
      threads.flatMap((thread) =>
        thread.comment.cells &&
        !thread.comment.cells.removed &&
        !thread.comment.deleted &&
        (!thread.comment.resolved || thread.comment.id === focused)
          ? [{ commentId: thread.comment.id, anchor: thread.comment.cells }]
          : [],
      ),
    [threads, focused],
  );
  const [cellTarget, setCellTarget] = useState<DriveCellAnchor | null>(null);
  const keepCellTarget = useCallback(
    (target: DriveCellAnchor | null) =>
      setCellTarget((current) => (JSON.stringify(current) === JSON.stringify(target) ? current : target)),
    [],
  );
  const [droppedCellTarget, setDroppedCellTarget] = useState<string | null>(null);
  const offeredCells =
    isSpreadsheet && commenting && focused === null && cellTarget && droppedCellTarget !== cellTargetKey(cellTarget)
      ? cellTarget
      : null;
  const refetchComments = comments.refetch;
  const hasCellComments = useRef(false);
  hasCellComments.current = threads.some((thread) => thread.comment.cells !== undefined);
  const cellShifts = useRef<Promise<void>>(Promise.resolve());
  const canMoveCellComments = canDo(item.access, "write", item.kind);
  const moveCellComments = useCallback(
    (shift: DriveCellShift) => {
      if (!canMoveCellComments || !hasCellComments.current) return;
      cellShifts.current = cellShifts.current
        .then(() => driveApi.shiftCellComments(item.id, [shift]))
        .then((result) => {
          if (result.moved > 0) void refetchComments();
        })
        .catch(() => {
          void refetchComments();
        });
    },
    [canMoveCellComments, item.id, refetchComments],
  );
  const sheetComments: SheetComments | null = isSpreadsheet
    ? {
        marks: cellMarks,
        focused,
        focusRequest,
        canComment: commenting,
        onTarget: keepCellTarget,
        onSheets: keepLiveSheets,
        onLinesMoved: moveCellComments,
      }
    : null;
  const offeredPlace = offeredSlide
    ? { slide: offeredSlide }
    : offeredBoard
      ? { board: offeredBoard }
      : offeredCells
        ? { cells: offeredCells }
        : null;
  const shownFrameNames = frameNames ?? noFrameNames;
  const filteredIds = useMemo<ReadonlySet<string> | null>(() => {
    if (!isDesign) return null;
    const conversations = designConversations(threads);
    const filter = designFilterShown(designFilter, filtersFor(conversations, me.id));
    if (!designFilterActive(filter)) return null;
    const matching = designThreadsMatching(conversations, filter, me.id, (thread) =>
      designThreadText(
        thread,
        {
          design: true,
          frameNames: shownFrameNames,
          liveRows: null,
          liveBlocks: null,
          liveSlides: null,
          liveBoardPieces: null,
          liveSheets: null,
        },
        me,
        t,
      ),
    );
    return new Set(matching.map((thread) => thread.comment.id));
  }, [isDesign, threads, designFilter, me, shownFrameNames, t]);
  const framePins = useMemo<FramePin[]>(
    () =>
      threads.flatMap((thread) =>
        thread.pin !== null && thread.comment.frame && (!thread.comment.resolved || thread.comment.id === focused)
          ? [
              {
                commentId: thread.comment.id,
                pin: thread.pin,
                anchor: thread.comment.frame,
                author: pinAuthorOf(thread.comment),
                ...(filteredIds && !filteredIds.has(thread.comment.id) ? { dimmed: true } : {}),
              },
            ]
          : [],
      ),
    [threads, focused, filteredIds],
  );
  const frameNotes = useMemo(
    () =>
      threads.flatMap((thread) =>
        thread.comment.kind === "note" && thread.comment.frame && !thread.comment.deleted
          ? [{ commentId: thread.comment.id, anchor: thread.comment.frame }]
          : [],
      ),
    [threads],
  );
  const focusedFrameThread = isDesign
    ? (threads.find((thread) => thread.comment.id === focused && thread.comment.frame) ?? null)
    : null;
  const pendingFrame = passage && "frame" in passage ? passage.frame : null;
  const frameComments: FrameComments | null = isDesign
    ? {
        pins: framePins,
        focused,
        pending: pendingFrame,
        me: { seed: me.id, name: me.name ?? me.email, picture: myPicture },
        canComment: commenting,
        onComment: (anchor, inPlace) => (inPlace && !Frame ? draftOnFrame(anchor) : commentOn({ frame: anchor })),
        onCancelDraft: () => setPassage(null),
        onCloseCard: () => setFocused(null),
        onFocus: focusComment,
        onFrames: keepFrameNames,
        card:
          !Frame && focusedFrameThread && focusedFrameThread.comment.frame ? (
            <ThreadCard
              thread={focusedFrameThread}
              item={item}
              me={me}
              canComment={commenting}
              frameLabel={frameNames?.get(focusedFrameThread.comment.frame.frame) ?? null}
              onClose={() => setFocused(null)}
            />
          ) : null,
        draft:
          frameDraft && pendingFrame
            ? (frameNumber) => (
                <DraftCard
                  key={`${pendingFrame.frame}:${pendingFrame.point.x}:${pendingFrame.point.y}`}
                  item={item}
                  anchor={pendingFrame}
                  frameNumber={frameNumber}
                  onSent={(commentId) => {
                    const still = passageRef.current;
                    if (!still || !("frame" in still) || still.frame !== pendingFrame) return;
                    setPassage(null);
                    setFocused(commentId);
                  }}
                  onCancel={() => setPassage(null)}
                />
              )
            : undefined,
        notes: frameNotes,
        note: (commentId) => {
          const found = threads.find((thread) => thread.comment.id === commentId);
          return found ? <NoteCard note={found.comment} item={item} me={me} /> : null;
        },
      }
    : null;
  const focus: CommentsFocus = {
    passage: frameDraft && pendingFrame ? null : (passage ?? offeredPlace),
    onDropPassage: () => {
      if (passage === null && offeredSlide) setDroppedSlideTarget(slideTargetKey(offeredSlide));
      if (passage === null && offeredBoard) setDroppedBoardTarget(boardTargetKey(offeredBoard));
      if (passage === null && offeredCells) setDroppedCellTarget(cellTargetKey(offeredCells));
      setPassage(null);
    },
    focused,
    onFocus: showComment,
    onClearFocus: () => setFocused(null),
    composerRef,
    liveRows: rowComments ? liveRows : null,
    liveBlocks: rowComments ? liveBlocks : null,
    liveSlides: slideComments ? liveSlides : null,
    liveBoardPieces: boardComments ? liveBoardPieces : null,
    liveSheets: sheetComments ? liveSheets : null,
    liveScenes: videoComments ? liveScenes : null,
    frameNames: isDesign ? (frameNames ?? noFrameNames) : null,
  };
  const passages: Passages = {
    marks,
    focused,
    onFocus: focusComment,
    onComment: commenting ? (anchor: DriveCommentAnchor) => commentOn({ anchor }) : null,
    onOpenComments: openComments,
  };
  const pagePassages: PagePassages = {
    marks: pageMarks,
    pieces: pagePieces,
    draft: passage && "pagePiece" in passage ? passage.pagePiece : null,
    pointing: commenting && !comparing && side === "comments",
    focused,
    onFocus: focusComment,
    onComment: commenting ? (chosen) => commentOn({ page: chosen }) : null,
    onPoint: commenting ? (chosen) => commentOn({ pagePiece: chosen }) : null,
  };

  const changesAvailable =
    (side === "versions" || Frame !== undefined) &&
    manifest?.kind === "artifact" &&
    changeKinds.has(manifest.artifactKind) &&
    shown > 1;
  const changesShown = showChanges && changesAvailable;
  const artifactManifest = manifest?.kind === "artifact" ? manifest : undefined;
  const roomKind = manifest ? roomKindOf(artifactManifest) : listedRoomKind(item);
  const roomWanted =
    keptAt === null &&
    !changesShown &&
    showingLive &&
    roomKind !== null &&
    !version.error &&
    (artifactManifest ? artifactPreviewMode(artifactManifest, tab) === "editor" : tab === "preview");
  const roomContent = roomWanted && artifactManifest ? artifactManifest.content : null;
  const roomSource = useDriveFileText(item.id, roomContent ?? noContent, roomContent !== null);
  const room = useDocumentRoom({
    itemId: item.id,
    version: shown,
    raw: roomContent !== null ? (roomSource.data ?? null) : null,
    enabled: roomWanted,
    canWrite: canDo(item.access, "write", item.kind),
    person: { id: me.id, name: me.name ?? me.email },
    kind: roomKind ?? "document",
  });
  const roomBinding = room.state === "ready" ? room.binding : null;
  const roomSettling = version.isLoading || (roomWanted && (roomSource.isLoading || room.state === "joining"));
  const designRoom = roomKind === "design" ? roomBinding : null;
  const roomLocked = room.state === "ready" && room.locked;
  useEffect(() => {
    if (!restoringFrame || !designRoom) return;
    const finish = (done: boolean) => {
      setRestoringFrame(null);
      setFrameRestoreFailed(!done);
    };
    if (roomLocked || !designRoom.canWrite) {
      finish(false);
      return;
    }
    const doc = designRoom.doc;
    const attempt = () => {
      if (!roomHasDesign(doc)) return;
      doc.off("update", attempt);
      finish(restoreDesignFrame(doc, restoringFrame));
    };
    doc.on("update", attempt);
    attempt();
    return () => doc.off("update", attempt);
  }, [restoringFrame, designRoom, roomLocked]);
  useEffect(() => {
    if (room.state === "ready") setLiveFrom((pinned) => pinned ?? shown);
    else if (room.state === "off") setLiveFrom(null);
  }, [room.state, shown]);
  const pendingCopy = usePendingCopy(
    item,
    room.state === "ready" && !room.locked ? roomBinding : null,
    roomKind ?? "document",
  );
  const comparingCopy = comparing && pendingCopy !== null;
  let content: ReactNode;
  if (version.isLoading)
    content = <ItemContentLoading kind={item.kind} artifactKind={item.artifactKind ?? knownArtifactKind(item.id)} />;
  else if (version.error || !manifest) {
    content = <ErrorState error={version.error} onRetry={() => void version.refetch()} />;
  } else if (manifest.kind === "conversation") {
    content = (
      <ConversationView
        item={item}
        manifest={manifest}
        localChatId={localChatId}
        proceed={proceed}
        passages={passages}
        footed={!Frame}
      />
    );
  } else if (manifest.kind === "artifact") {
    content = (
      <RowCommentsContext.Provider value={rowComments}>
        <SheetCommentsContext.Provider value={sheetComments}>
          <BoardCommentsContext.Provider value={boardComments}>
            <SlideCommentsContext.Provider value={slideComments}>
              <BlockCommentsContext.Provider value={blockComments}>
                <FrameCommentsContext.Provider value={frameComments}>
                  <VersionFrameContext.Provider value={versionFrame}>
                    <FrameLinksContext.Provider value={frameLinks}>
                      <SelectedFrameContext.Provider value={setSelectedFrame}>
                        <VideoCommentsContext.Provider value={videoComments}>
                          <ArtifactView
                            item={item}
                            version={shown}
                            manifest={manifest}
                            tab={tab}
                            showChanges={changesShown}
                            room={roomBinding}
                            roomLocked={room.state === "ready" && room.locked}
                            opening={room.state === "joining" && canDo(item.access, "write", item.kind)}
                            passages={pagePassages}
                          />
                        </VideoCommentsContext.Provider>
                      </SelectedFrameContext.Provider>
                    </FrameLinksContext.Provider>
                  </VersionFrameContext.Provider>
                </FrameCommentsContext.Provider>
              </BlockCommentsContext.Provider>
            </SlideCommentsContext.Provider>
          </BoardCommentsContext.Provider>
        </SheetCommentsContext.Provider>
      </RowCommentsContext.Provider>
    );
  } else if (manifest.kind === "file") {
    content = <FileView item={item} manifest={manifest} filmComments={filmComments} />;
  } else if (manifest.kind === "page" && page) {
    content = linkWaiting ? (
      <ArtifactLoading kind={hostedKind} />
    ) : (
      <PageView item={item} version={shown} manifest={manifest} selection={page.selection} passages={pagePassages} />
    );
  } else content = <FilesView item={item} manifest={manifest} />;
  const download = contentOf(manifest);
  const openCommentCount = openCount(comments.data?.comments ?? [], frameNames ?? noFrameNames);
  const waitingMentions = designWaitingCount(threads, shownFrameNames, me);
  const commentsOpen = sheet && sideTab === "comments";
  const openMentions = () => {
    setDesignFilter({ ...noDesignCommentsFilter, only: "mentions" });
    openComments();
  };
  const presentable =
    keptAt === null && manifest?.kind === "artifact" && editableKindViewFor(manifest.artifactKind)?.Presenter != null;
  const pageShowable = page !== null && pagePresentable(page.manifest, page.selection);
  const readsDocument =
    artifactManifest?.artifactKind === "document" && artifactPreviewMode(artifactManifest, tab) === "editor";
  const find = readsDocument ? () => askDocument(item.id, "find") : null;
  const outline = readsDocument ? () => askDocument(item.id, "outline") : null;
  const moreRows: MoreRow[] = [];
  if (find) {
    moreRows.push({
      key: "find",
      Icon: SearchIcon,
      label: t("work.document.find.open"),
      hint: shortcutText("Mod+F"),
      onClick: find,
    });
  }
  if (!keptAt && roomBinding && item.kind === "artifact" && canDo(item.access, "write", item.kind)) {
    moreRows.push({
      key: "edit",
      Icon: PencilSimpleIcon,
      label: t("drive.edit.button"),
      onClick: () => {
        if (!editing.busy) editing.start();
      },
    });
  }
  if (manifest && hasPreviewTab(manifest)) {
    moreRows.push({
      key: "source",
      Icon: tab === "preview" ? CodeIcon : EyeIcon,
      label: t(tab === "preview" ? "drive.item.showCode" : "drive.item.showPreview"),
      onClick: () => setTab(tab === "preview" ? "code" : "preview"),
    });
  }
  if (isVideo) {
    moreRows.push(
      {
        key: "download",
        Icon: DownloadSimpleIcon,
        label: t("video.downloadAsMp4"),
        onClick: () => videoDownloads.whenShown(item.id, "mp4"),
      },
      {
        key: "download-gif",
        Icon: GifIcon,
        label: t("video.downloadAsGif"),
        onClick: () => videoDownloads.whenShown(item.id, "gif"),
      },
    );
  } else if (download && item.kind !== "file") {
    moreRows.push({
      key: "download",
      Icon: DownloadSimpleIcon,
      label: t("drive.item.download"),
      onClick: () => files.download(download),
    });
  }
  if (pageTrail && pageHasContext(pageTrail.manifest) && pageTrail.selection.tab !== drivePageContextTab) {
    moreRows.push({
      key: "context",
      Icon: SparkleIcon,
      label: t("drive.page.context.open"),
      onClick: () => pageTrail.onSelect({ tab: drivePageContextTab, entry: null }),
    });
  }

  if (page && linkedHosted) {
    return (
      <ItemView
        key={linkedHosted.id}
        item={linkedHosted}
        me={me}
        side={side}
        onSide={onSide}
        host={{ item, back, page }}
        Frame={Frame}
      />
    );
  }

  const presentation = (
    <>
      {presenting && manifest?.kind === "artifact" ? (
        <DrivePresentation
          item={item}
          manifest={manifest}
          startTarget={presenting.from}
          onExit={() => setPresenting(null)}
        />
      ) : null}
      {presenting && page && pageShowable ? (
        <PagePresentation
          item={item}
          version={shown}
          manifest={page.manifest}
          selection={page.selection}
          onExit={() => setPresenting(null)}
        />
      ) : null}
    </>
  );

  if (Frame)
    return (
      <Frame
        item={item}
        shell={shell}
        me={me}
        back={crumbBack.to}
        keptAt={keptAt}
        manifest={manifest}
        failure={manifest || version.isLoading ? null : { error: version.error, onRetry: version.refetch }}
        content={content}
        tabs={pageTrail}
        page={page}
        side={side}
        onSide={onSide}
        room={room}
        versions={{
          shown: showingLive ? item.currentVersion : shown,
          live: showingLive,
          openFrame: isDesign ? openFrame : null,
          pressedFrame,
          scope: frameScope,
          restoreFrameFailed: frameRestoreFailed,
          onRestoreFrame: restoreFrame,
          onView: viewVersion,
          onViewFrame: viewFrame,
        }}
        changes={changesAvailable ? { on: showChanges, onToggle: () => setShowChanges(!showChanges) } : null}
        code={
          manifest && hasPreviewTab(manifest)
            ? { on: tab === "code", onToggle: () => setTab(tab === "code" ? "preview" : "code") }
            : null
        }
        find={find}
        outline={outline}
        editing={editing}
        proceed={proceed}
        localChatId={localChatId}
        comments={{
          open: openCommentCount,
          waiting: waitingMentions,
          onWaiting: openMentions,
          focus,
          filtering: designFiltering,
        }}
        isVideo={isVideo}
        onPresent={presentable || pageShowable ? (from?: string) => setPresenting({ from: from ?? null }) : null}
        asksToShare={share.open}
        copy={pendingCopy}
        presentation={presentation}
      />
    );

  return (
    <>
      <div className="top b drive-item-top">
        <Link to={crumbBack.to} className="ib" aria-label={t("common.back")} title={t("common.back")}>
          <ArrowLeftIcon size={18} weight="bold" />
        </Link>
        <nav className="drive-crumbs" aria-label={t("drive.item.where")}>
          <Link to={crumbBack.to} className="drive-crumb">
            {crumbBack.label}
          </Link>
          <CaretRightIcon size={12} weight="bold" className="faint" aria-hidden="true" />
          <h1 className="drive-item-title" title={shell.title}>
            {shell.title}
          </h1>
        </nav>
        <OriginChip item={shell} />
        {shell.access.owner ? null : (
          <span className={`tag${canDo(shell.access, "write", shell.kind) ? " plan" : ""}`}>{t(roleTag(shell))}</span>
        )}
        {shell.held ? <span className="tag drive-held-tag">{t("drive.held.tag")}</span> : null}
        <StatusControl item={shell} />
        {pageTrail ? (
          <PageTabs manifest={pageTrail.manifest} selection={pageTrail.selection} onSelect={pageTrail.onSelect} />
        ) : null}
        <span className="sp" />
        {changesAvailable ? (
          <span className="file-changes">
            <SettingSwitch label={t("drive.item.showChanges")} checked={showChanges} onChange={setShowChanges} />
            <span aria-hidden="true">{t("drive.item.showChanges")}</span>
          </span>
        ) : null}
        {presentable && manifest?.kind === "artifact" ? (
          <button type="button" className="btn p" onClick={() => setPresenting({ from: null })}>
            <PlayIcon size={15} weight="fill" />
            {t(isVideo ? "video.watch" : "drive.item.present")}
          </button>
        ) : null}
        {pageShowable ? (
          <button type="button" className="btn p" onClick={() => setPresenting({ from: null })}>
            <PlayIcon size={15} weight="fill" />
            {t("drive.item.present")}
          </button>
        ) : null}
        {!keptAt && item.kind === "conversation" && manifest ? (
          localChatId ? (
            <Link to={`/c/${localChatId}`} className="btn p">
              {t("drive.item.openChat")}
            </Link>
          ) : (
            <button type="button" className="btn p" disabled={proceed.busy} onClick={proceed.start}>
              <ArrowBendUpRightIcon size={15} weight="bold" />
              {t("drive.item.continue")}
            </button>
          )
        ) : null}
        {room.state !== "off" && room.reconnecting ? <RoomReconnecting /> : null}
        {room.state === "ready" && room.modelWork ? (
          <RoomModelWork
            work={room.modelWork}
            canStop={room.binding.canWrite && !room.locked}
            onStop={room.stopModel}
          />
        ) : null}
        {room.state === "ready" ? <RoomPresence people={room.people} /> : null}
        {!keptAt &&
        !roomBinding &&
        !roomSettling &&
        item.kind === "artifact" &&
        canDo(item.access, "write", item.kind) ? (
          <button
            type="button"
            className="btn"
            aria-label={t("drive.edit.button")}
            title={t("drive.edit.button")}
            disabled={editing.busy}
            onClick={editing.start}
          >
            <PencilSimpleIcon size={15} weight="bold" />
            <span className="top-label wide">{t("drive.edit.button")}</span>
          </button>
        ) : null}
        {item.kind === "file" && download ? (
          <button
            type="button"
            className="btn sm"
            aria-label={t("drive.item.downloadFile", { name: download.name })}
            onClick={() => files.download(download)}
          >
            <DownloadSimpleIcon size={15} weight="bold" />
            <span className="top-label">{t("drive.item.download")}</span>
          </button>
        ) : null}
        <AudienceChip item={shell} />
        {!keptAt ? <PinButton target={{ itemId: shell.id, title: shell.title }} actions={pins} /> : null}
        {!keptAt && showingLive ? <DriveInstallButton item={item} manifest={manifest} /> : null}
        {!keptAt && canDo(shell.access, "share", shell.kind) ? (
          <button
            type="button"
            className="btn"
            aria-label={t("drive.share.button")}
            title={t("drive.share.button")}
            onClick={() => setShare((current) => ({ open: true, session: current.session + 1 }))}
          >
            <UserPlusIcon size={16} weight="bold" />
            <span className="top-label">{t("drive.share.button")}</span>
          </button>
        ) : null}
        {!keptAt ? (
          <button
            type="button"
            className={`ib drive-comments-button${commentsOpen ? " on" : ""}`}
            aria-label={
              waitingMentions > 0
                ? t("drive.comments.openCountWaiting", {
                    count: number(openCommentCount),
                    waiting: plural("drive.comments.waitingMentions", waitingMentions),
                  })
                : openCommentCount > 0
                  ? t("drive.comments.openCount", { count: number(openCommentCount) })
                  : t("drive.comments.open")
            }
            title={
              waitingMentions > 0
                ? t("drive.comments.openCountWaiting", {
                    count: number(openCommentCount),
                    waiting: plural("drive.comments.waitingMentions", waitingMentions),
                  })
                : t("drive.comments.open")
            }
            aria-pressed={commentsOpen}
            onClick={() => (waitingMentions > 0 && !commentsOpen ? openMentions() : toggleSide("comments"))}
          >
            <ChatCenteredTextIcon size={18} weight="bold" />
            {waitingMentions > 0 ? (
              <span className="drive-comments-count num" aria-hidden="true">
                {number(waitingMentions)}
              </span>
            ) : openCommentCount > 0 ? (
              <span className="drive-comments-count num quiet" aria-hidden="true">
                {number(openCommentCount)}
              </span>
            ) : null}
          </button>
        ) : null}
        {!keptAt && item.currentVersion > 1 ? (
          <button
            type="button"
            className={`ib${sheet && sideTab === "versions" ? " on" : ""}`}
            aria-label={t("drive.versions.tab")}
            title={t("drive.versions.tab")}
            aria-pressed={sheet && sideTab === "versions"}
            onClick={() => toggleSide("versions")}
          >
            <ClockCounterClockwiseIcon size={18} weight="bold" />
          </button>
        ) : null}
        <button
          type="button"
          className={`ib${sheet && sideTab === "about" ? " on" : ""}`}
          aria-label={t("drive.item.aboutFile")}
          title={t("drive.item.aboutFile")}
          aria-pressed={sheet && sideTab === "about"}
          onClick={() => toggleSide("about")}
        >
          <InfoIcon size={18} weight="bold" />
        </button>
        <MoreMenu rows={moreRows} />
      </div>
      {pins.toast}
      {room.state !== "off" && room.locked && room.offlineMs !== null ? (
        <RoomOfflineNotice offlineMs={room.offlineMs} pending={room.pending} onRetry={room.retry} />
      ) : null}
      {pendingCopy && !comparingCopy ? (
        <CopyNotice
          pending={pendingCopy}
          onCompare={() => {
            onSide(null);
            setComparing(true);
          }}
        />
      ) : null}
      {keptAt ? (
        <div className="drive-item-alert">
          <div className="notice drive-offline-notice" role="status">
            <CloudSlashIcon size={16} aria-hidden="true" />
            <span>
              <span className="nt">{t("drive.offline.copy")}</span>{" "}
              {t("drive.offline.copyBody", { when: relativeTime(keptAt) })}
            </span>
          </div>
        </div>
      ) : null}
      {item.held ? (
        <div className="drive-item-alert">
          <div className="notice info drive-held-notice" role="note">
            <LockSimpleIcon size={16} aria-hidden="true" />
            <span>
              <span className="nt">{t("drive.held.title")}</span> {t("drive.held.body")}
            </span>
          </div>
        </div>
      ) : null}
      {files.failed ? (
        <div className="drive-item-alert">
          <DownloadFailed />
        </div>
      ) : null}
      {editing.failure ? (
        <div className="drive-item-alert">
          <p className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t(editing.failure)}
          </p>
        </div>
      ) : null}
      <div className="drive-item">
        <div className="drive-item-main">
          {!showingLive ? (
            <OldVersionBar
              item={item}
              number={shown}
              frame={isDesign ? openFrame : null}
              onRestoreFrame={restoreFrame}
              onBack={() => viewVersion(null)}
            />
          ) : null}
          {frameRestoreFailed ? (
            <p className="help err drive-frame-restore-failed" role="alert">
              <WarningCircleIcon size={14} />
              {t("drive.versions.restoreFrameFailed")}
            </p>
          ) : null}
          {pageTrail ? (
            <PageOldVersionBar
              manifest={pageTrail.manifest}
              selection={pageTrail.selection}
              onBack={() => pageTrail.onSelect({ tab: pageTrail.selection.tab, entry: null })}
            />
          ) : null}
          {content}
        </div>
        {comparingCopy && pendingCopy ? (
          <CopyComparePanel pending={pendingCopy} onClose={() => setComparing(false)} />
        ) : sheet ? (
          <SidePanel
            item={item}
            me={me}
            viewing={showingLive ? item.currentVersion : shown}
            onView={viewVersion}
            openFrame={pressedFrame}
            onViewFrame={viewFrame}
            frameScope={frameScope}
            offline={keptAt !== null}
            tab={sideTab}
            onClose={() => onSide(null)}
            focus={focus}
            page={page}
            editingLive={roomBinding !== null}
            narrow={isDesign}
            designFiltering={designFiltering}
          />
        ) : null}
      </div>
      {presentation}
      <DriveShareDialog
        key={share.session}
        open={share.open}
        item={shell}
        onClose={() => setShare((current) => ({ ...current, open: false }))}
      />
    </>
  );
}

type AskState = "idle" | "busy" | "sent" | "missing" | "failed";

export function useAskForAccess(itemId: string, onGranted: () => void) {
  const [role, setRole] = useState<DriveRole>("viewer");
  const [state, setState] = useState<AskState>("idle");
  const ask = async () => {
    setState("busy");
    try {
      await driveApi.requestAccess(itemId, role);
      setState("sent");
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "unknown";
      if (code === "already_has_access") {
        onGranted();
        return;
      }
      setState(code === "not_found" ? "missing" : "failed");
    }
  };
  return { role, setRole, state, ask };
}

function AskForAccess({ itemId, onGranted }: { itemId: string; onGranted: () => void }) {
  const { t } = useI18n();
  const { role, setRole, state, ask } = useAskForAccess(itemId, onGranted);
  if (state === "missing") {
    return (
      <EmptyState icon={<HardDrivesIcon size={26} />} title={t("drive.request.missing")}>
        <Link to={driveHomePath} className="btn sm">
          {t("drive.backToMine")}
        </Link>
      </EmptyState>
    );
  }
  return (
    <EmptyState icon={<LockSimpleIcon size={26} />} title={t("drive.request.title")}>
      {state === "sent" ? (
        <p className="sub2" role="status">
          {t("drive.request.sent")}
        </p>
      ) : (
        <>
          <p className="sub2">{t("drive.request.help")}</p>
          <div className="drive-request-row">
            <SelectMenu
              className="drive-share-select"
              label={t("drive.request.role")}
              value={role}
              groups={[
                {
                  options: (["viewer", "commenter", "editor"] as const).map((option) => ({
                    value: option,
                    label: t(requestRoleLabel[option]),
                  })),
                },
              ]}
              onChange={setRole}
            />
            <button type="button" className="btn p" disabled={state === "busy"} onClick={() => void ask()}>
              {t("drive.request.ask")}
            </button>
          </div>
          {state === "failed" ? (
            <p className="help err" role="alert">
              <WarningCircleIcon size={14} />
              {t("drive.request.failed")}
            </p>
          ) : null}
        </>
      )}
      <Link to={driveHomePath} className="btn sm g">
        {t("drive.backToMine")}
      </Link>
    </EmptyState>
  );
}

export function DriveItemScreen() {
  const { itemId = "" } = useParams();
  const item = useDriveItem(itemId);
  useRecordOpen(item.data);
  const [sideFor, setSideFor] = useState<{ itemId: string; tab: SideTab } | null>(null);
  const missing = item.error instanceof ApiError && (item.error.status === 404 || item.error.status === 403);
  if (item.data?.kind === "folder") return <Navigate to={`/drive/f/${item.data.id}`} replace />;
  const side = sideFor?.itemId === itemId ? sideFor.tab : null;
  const onSide = (tab: SideTab | null) => setSideFor(tab ? { itemId, tab } : null);
  const skeleton = <DriveItemLoading itemId={itemId} />;
  const view = (data: DriveItem, me: DriveMe) =>
    data.kind === "screens" ? (
      <ScreensItemView key={data.id} item={data} />
    ) : (
      <ItemView key={data.id} item={data} me={me} side={side} onSide={onSide} />
    );
  return (
    <main className="main">
      {item.data?.kind === "screens" ? <ScreenHead title={item.data.title} parent="/files" /> : null}
      <DriveGate
        offline={() => (item.data?.offlineCopyOf ? view(item.data, offlineViewer(item.data)) : null)}
        loading={skeleton}
      >
        {(me) => {
          if (item.isLoading) return skeleton;
          if (missing) return <AskForAccess itemId={itemId} onGranted={() => void item.refetch()} />;
          if (item.error || !item.data) {
            return <ErrorState error={item.error} onRetry={() => void item.refetch()} />;
          }
          return view(item.data, me);
        }}
      </DriveGate>
    </main>
  );
}
