import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import type {
  ArtifactSelection,
  ArtifactSummary,
  ArtifactVersion,
  ArtifactVersionInfo,
  MessageSelection,
  ModelSelection,
} from "@polen/shared";
import type { LivePreview } from "../../../lib/conversation-stream.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { ArtifactView } from "../../drive/artifact-preview.tsx";
import { useChatRoom, type ChatRoom } from "../../drive/chat-room.ts";
import { RoomModelWork, RoomOfflineNotice, RoomPresence, RoomReconnecting } from "../../drive/document-room.tsx";
import { DriveEditFrame, namesInRoom, useDriveVersionNames } from "../../drive/edit-in-polen.tsx";
import { useArtifactVersion } from "../artifacts/api.ts";
import { ArtifactChanges, ChangesToggle } from "../motion/artifact-changes.tsx";
import { KindTile } from "../shared/kind-tile.tsx";
import { ArtifactFileActions, ArtifactSub, PanelHead } from "../shared/panel-head.tsx";
import { usePanelPlace } from "../shared/panel-place.ts";
import {
  DraftState,
  EditableDownload,
  EditableExportMenu,
  EditableFindButton,
  EditablePresentButton,
  EditableSurface,
} from "./editable-surface.tsx";
import { askAboutSelection } from "./editing-store.ts";
import { editableKindViewFor } from "./registry.ts";
import { useEditableDraft } from "./use-editable-draft.ts";
import { useSendRequest } from "./use-send-request.ts";
import { ArtifactVideoComments } from "./video/artifact-comments.tsx";

function EditableChanges({ artifact, version }: { artifact: ArtifactSummary; version: ArtifactVersion }) {
  const entry = editableKindViewFor(artifact.kind);
  const previous = useArtifactVersion(artifact.id, version.version - 1);
  const toText = entry?.diffText ?? (() => null);
  const before = previous.data ? (toText(previous.data.content) ?? "") : null;
  return (
    <ArtifactChanges
      before={before}
      after={toText(version.content) ?? ""}
      from={version.version - 1}
      to={version.version}
    />
  );
}

export function liveDraftFor(
  live: LivePreview | null,
  artifactId: string,
  shownVersion: number,
): { raw: string; focus: string | null; activity: LivePreview["preview"]["activity"] } | null {
  if (!live) return null;
  const forThis = live.preview.artifactId === artifactId || live.result?.artifactId === artifactId;
  if (!forThis || (live.result && shownVersion >= live.result.version)) return null;
  return { raw: live.preview.content, focus: live.preview.focus, activity: live.preview.activity };
}

function readOnlyReason(
  artifact: ArtifactSummary,
  version: number,
  busy: boolean,
): "old_version" | "ai_writing" | null {
  if (busy) return "ai_writing";
  return version !== artifact.latestVersion ? "old_version" : null;
}

function RoomStatus({ live }: { live: ChatRoom }) {
  const { room } = live;
  if (room.state !== "ready") return null;
  return (
    <>
      {room.reconnecting ? <RoomReconnecting /> : null}
      {room.modelWork ? (
        <RoomModelWork work={room.modelWork} canStop={room.binding.canWrite && !room.locked} onStop={room.stopModel} />
      ) : null}
      <RoomPresence people={room.people} />
    </>
  );
}

export function EditableArtifactPanel({
  conversationId,
  artifact,
  version,
  versions,
  model,
  busy,
  live: preview = null,
  showChanges,
  onShowChanges,
  onPickVersion,
  onClose,
  openVersions = false,
  onVersionsOpened,
}: {
  conversationId: string;
  artifact: ArtifactSummary;
  version: ArtifactVersion;
  versions: ArtifactVersionInfo[];
  model: ModelSelection | null;
  busy: boolean;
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
  const names = useDriveVersionNames(artifact);
  const reason = readOnlyReason(artifact, version.version, busy);
  const chatRoom = useChatRoom({ artifact, shownVersion: version.version, busy });
  const live = chatRoom.live?.room.state === "ready" ? chatRoom.live : null;
  const shownNames = live ? namesInRoom(names, version.version, t("drive.edit.versionLive")) : names;
  const typed = useEditableDraft({
    artifact,
    version,
    conversationId,
    editable: reason === null && chatRoom.state === "off",
  });
  const draft = reason === "old_version" ? { ...typed, raw: version.content, status: "idle" as const } : typed;
  const [focus, setFocus] = useState<string | null>(null);
  const send = useSendRequest();
  const canShowChanges = version.version > 1 && Boolean(editableKindViewFor(artifact.kind)?.diffText);
  const showingChanges = showChanges && canShowChanges;
  const liveDraft = live ? null : liveDraftFor(preview, artifact.id, version.version);
  const writingVersion = liveDraft ? (preview?.preview.baseVersion ?? version.version) + 1 : null;
  const shownRaw = live ? live.raw : draft.raw;
  const askPolen = useMemo(
    () => (selection: ArtifactSelection, text?: string) =>
      askAboutSelection(
        conversationId,
        { ...selection, artifactId: artifact.id, version: version.version, title: artifact.title },
        text,
      ),
    [conversationId, artifact.id, artifact.title, version.version],
  );
  const shownSurface =
    live && live.room.state === "ready" ? (
      <ArtifactView
        item={live.item}
        version={live.version}
        manifest={live.manifest}
        tab="preview"
        showChanges={false}
        room={live.room.binding}
        roomLocked={live.room.locked}
        onAskPolen={askPolen}
      />
    ) : (
      <EditableSurface
        artifact={artifact}
        version={version.version}
        draft={draft}
        readOnlyReason={reason}
        onAskPolen={(selection, text) => askAboutSelection(conversationId, selection, text)}
        onFocusTarget={setFocus}
        live={liveDraft}
        onOpenLatest={() => onPickVersion(artifact.latestVersion)}
      />
    );
  return (
    <section className="artifact-panel editable-panel" aria-label={artifact.title}>
      <PanelHead
        tile={<KindTile kind={artifact.kind} />}
        title={artifact.title}
        closeLabel={t("work.artifact.close")}
        onClose={onClose}
        sub={
          <ArtifactSub
            artifact={artifact}
            author={version.author}
            version={version.version}
            createdAt={live ? null : version.createdAt}
            versions={versions}
            names={shownNames}
            onPick={onPickVersion}
            openVersions={openVersions}
            draftStatus={draft.status}
            writingVersion={writingVersion}
            {...(onVersionsOpened ? { onVersionsOpened } : {})}
          />
        }
        status={live ? <RoomStatus live={live} /> : null}
        actions={
          <>
            {canShowChanges ? (
              <ChangesToggle showing={showingChanges} onToggle={() => onShowChanges(!showingChanges)} />
            ) : null}
            <EditablePresentButton artifact={artifact} raw={shownRaw} startTarget={focus} />
            {showingChanges ? null : (
              <EditableFindButton artifact={artifact} shownId={live ? live.item.id : artifact.id} />
            )}
            <EditableExportMenu artifact={artifact} raw={shownRaw} />
            <ArtifactFileActions artifact={artifact} />
            <EditableDownload
              artifact={artifact}
              shownId={live ? live.item.id : artifact.id}
              raw={shownRaw}
              disabled={reason === "ai_writing"}
              onSend={(text) => send(conversationId, text)}
            />
          </>
        }
      />
      {live?.room.state === "ready" && live.room.locked && live.room.offlineMs !== null ? (
        <RoomOfflineNotice offlineMs={live.room.offlineMs} pending={live.room.pending} onRetry={live.room.retry} />
      ) : null}
      <DriveEditFrame artifact={artifact} inRoom={live !== null}>
        <div className="artifact-body">
          {showingChanges ? (
            <EditableChanges artifact={artifact} version={version} />
          ) : artifact.kind === "video" && version.version === artifact.latestVersion ? (
            <ArtifactVideoComments artifact={artifact}>{shownSurface}</ArtifactVideoComments>
          ) : (
            shownSurface
          )}
        </div>
      </DriveEditFrame>
      {place ? (
        <place.Bar
          file={{
            artifact,
            version,
            raw: shownRaw,
            shownId: live ? live.item.id : artifact.id,
            versions,
            names: shownNames,
            model,
            startTarget: focus,
            changes: canShowChanges ? { on: showingChanges, onToggle: () => onShowChanges(!showingChanges) } : null,
            code: null,
            writing: reason === "ai_writing",
            openVersions,
            ...(onVersionsOpened ? { onVersionsOpened } : {}),
            onPickVersion,
            onSend: (text) => send(conversationId, text),
          }}
        />
      ) : null}
    </section>
  );
}

export function useEditableFile(artifact: ArtifactSummary, version: ArtifactVersion) {
  const navigate = useNavigate();
  const send = useSendRequest();
  const reason = readOnlyReason(artifact, version.version, false);
  const typed = useEditableDraft({ artifact, version, conversationId: null, editable: reason === null });
  const draft = reason === "old_version" ? { ...typed, raw: version.content, status: "idle" as const } : typed;
  const conversationId = artifact.conversationId;
  const [focus, setFocus] = useState<string | null>(null);
  const toChat = () => navigate(`/c/${conversationId}?artifact=${artifact.id}`);
  return {
    reason,
    draft,
    focus,
    setFocus,
    onSend: conversationId
      ? async (text: string) => {
          await draft.commit();
          await send(conversationId, text);
          void toChat();
        }
      : null,
    onAskPolen: conversationId
      ? (selection: MessageSelection, text?: string) => {
          void draft.commit().finally(() => {
            askAboutSelection(conversationId, selection, text);
            void toChat();
          });
        }
      : null,
    onOpenChat: conversationId
      ? () =>
          draft
            .commit()
            .catch(() => undefined)
            .then(toChat)
      : null,
  };
}

export function EditableArtifactFile({
  artifact,
  version,
  onOpenLatest,
}: {
  artifact: ArtifactSummary;
  version: ArtifactVersion;
  onOpenLatest?: () => void;
}) {
  const { reason, draft, focus, setFocus, onSend, onAskPolen } = useEditableFile(artifact, version);
  return (
    <div className="editable-file">
      <div className="editable-file-bar">
        <DraftState status={draft.status} />
        <span className="sp" />
        <EditablePresentButton artifact={artifact} raw={draft.raw} startTarget={focus} />
        <EditableFindButton artifact={artifact} />
        <EditableExportMenu artifact={artifact} raw={draft.raw} />
        <EditableDownload artifact={artifact} raw={draft.raw} onSend={onSend} />
      </div>
      <EditableSurface
        artifact={artifact}
        version={version.version}
        draft={draft}
        readOnlyReason={reason}
        onAskPolen={onAskPolen}
        onFocusTarget={setFocus}
        {...(onOpenLatest ? { onOpenLatest } : {})}
      />
    </div>
  );
}
