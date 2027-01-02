import {
  DriveFrameElement,
  sceneStarts,
  videoMarkBox,
  videoMarkLimits,
  videoMomentTarget,
  videoSceneName,
  videoSize,
  videoSoundList,
  type DriveVideoAnchor,
  type HtmlDeckFrameEvent,
  type Video,
  type VideoMarkStroke,
  type VideoScene,
} from "@polen/shared";
import type { LiveRoomSnapshot } from "@polen/shared/live-room";
import { ArrowUUpLeftIcon } from "@phosphor-icons/react";
import { ChatCircleIcon, CursorTextIcon, SparkleIcon } from "../../../../components/icons.tsx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { prefersReducedMotion } from "../../../../components/motion.tsx";
import { useI18n } from "../../../../lib/i18n.tsx";
import type { DeckFrameHandle } from "../../../deck/deck-frame.tsx";
import {
  elementKey,
  elementTarget,
  toolbarPlace,
  useStageSize,
  type SelectedElement,
} from "../../../deck/selection.ts";
import { useDeckHistory } from "../../../slides/editor/history.ts";
import { pinAuthorOf } from "../design/frame-comments.tsx";
import type { EditableEditorProps } from "../kind-view.tsx";
import { useEditableImageSource } from "../images.tsx";
import { useLiveRoomContent } from "../live-room-content.ts";
import { DraftDock, ThreadDock } from "./comment-dock.tsx";
import { Controls } from "./controls.tsx";
import { roomVideoOf } from "./copy-changes.ts";
import { DownloadNote } from "./download-note.tsx";
import { videoDownloads } from "./downloads.ts";
import { DrawingSheet, VideoInk } from "./ink.tsx";
import { useVideoAssets, VideoPicture, videoRatio } from "./picture.tsx";
import { useVideoPlayer } from "./playback.ts";
import { useVideoSound } from "./sound.ts";
import { videoTime } from "./time.ts";
import { Timeline, type TimelineMark } from "./timeline.tsx";
import { anchorMoment, emptyDraft, momentOf, sameMoment, useVideoComments, type MarkDraft } from "./video-comments.ts";
import "../../../slides/slides.css";
import "../deck/deck.css";
import "./video.css";

const readRoom = (snapshot: LiveRoomSnapshot | null): Video | null => (snapshot ? roomVideoOf(snapshot) : null);

export function withSceneHtml(video: Video, sceneId: string, html: string): Video {
  return { ...video, scenes: video.scenes.map((scene) => (scene.id === sceneId ? { ...scene, html } : scene)) };
}

export default function VideoEditor({
  artifactId,
  version,
  title,
  content: savedContent,
  readOnly: viewOnly,
  onChange,
  onAskPolen,
  onFocusTarget,
  changed = null,
  writing = null,
  room = null,
}: EditableEditorProps<Video>) {
  const { t } = useI18n();
  const stage = useStageSize();
  const canvas = useStageSize();
  const frame = useRef<DeckFrameHandle>(null);
  const live = useLiveRoomContent(room, readRoom);
  const content = live.content ?? savedContent;
  const readOnly = viewOnly || (room !== null && !live.writable);
  const ownHistory = useDeckHistory(content, onChange);
  const roomHistory = live.history;
  const [held, setHeld] = useState<{ video: Video; base: LiveRoomSnapshot } | null>(null);
  const shown = held?.video ?? content;
  const history = useMemo(
    () =>
      live.content
        ? {
            ...roomHistory,
            undo: () => {
              setHeld(null);
              roomHistory.undo();
            },
            redo: () => {
              setHeld(null);
              roomHistory.redo();
            },
          }
        : ownHistory,
    [live.content, roomHistory, ownHistory],
  );
  const assets = useVideoAssets(content);
  const player = useVideoPlayer(shown);
  const { index, open, playScene } = player;
  const { running } = player.playback;
  const scene = shown.scenes[index] as VideoScene;
  const imageSource = useEditableImageSource();
  useVideoSound(shown, player.playback, imageSource, writing !== null);
  const onScreen = useRef({ title, video: shown, imageSource });
  useLayoutEffect(() => {
    onScreen.current = { title, video: shown, imageSource };
  });
  const [selection, setSelection] = useState<{ video: Video; event: SelectedElement } | null>(null);
  const selected =
    selection && !running && selection.video === shown && selection.event.index === index ? selection.event : null;

  useEffect(() => {
    onFocusTarget?.(scene.id);
  }, [onFocusTarget, scene.id]);

  useEffect(() => videoDownloads.show(artifactId, () => onScreen.current), [artifactId]);

  const publish = live.publish;
  useEffect(() => {
    if (room) publish(scene.id, []);
  }, [room, publish, scene.id]);

  useEffect(() => {
    if (!running) return;
    setSelection(null);
    setHeld(null);
  }, [running]);

  const writingId = writing ? (writing.focus ?? content.scenes.at(-1)?.id ?? null) : null;
  const writingAt = content.scenes.findIndex((candidate) => candidate.id === writingId);
  const writingScene = content.scenes[writingAt];
  const written = writingScene ? `${writingScene.html}\n${writingScene.draw ?? ""}` : null;
  useEffect(() => {
    if (writingAt < 0 || written === null) return;
    if (prefersReducedMotion()) open(writingAt);
    else playScene(writingAt);
  }, [writingAt, written, open, playScene]);

  const changedAt = changed ? content.scenes.findIndex((candidate) => changed.targets.includes(candidate.id)) : -1;
  const alreadyOnIt = useRef(false);
  alreadyOnIt.current = running || (changed?.targets.includes(scene.id) ?? false);
  useEffect(() => {
    if (changedAt >= 0 && !alreadyOnIt.current) open(changedAt);
  }, [changedAt, open]);

  const letGo = () => {
    setSelection(null);
    setHeld(null);
  };

  const comments = useVideoComments();
  const [draft, setDraft] = useState<MarkDraft | null>(null);
  const starts = useMemo(() => sceneStarts(shown), [shown]);
  const here = momentOf(starts, index, player.playback.at);
  const drawnAt = draft?.moment ?? here;
  const away = !running && !sameMoment(drawnAt, here);
  const thread = comments?.threads.find(({ comment }) => comment.id === comments.focused) ?? null;
  const threadMoment = thread ? anchorMoment(thread.anchor, shown, starts) : null;
  const threadOnScreen = !draft && !running && threadMoment !== null && sameMoment(threadMoment, here);
  const marks: TimelineMark[] = (comments?.threads ?? []).flatMap(({ comment, anchor }) => {
    const moment = anchorMoment(anchor, shown, starts);
    if (!moment) return [];
    const on = comment.id === comments?.focused;
    return [{ commentId: comment.id, scene: anchor.scene, at: moment.at, author: pinAuthorOf(comment), on }];
  });

  const onScenes = comments?.onScenes;
  useEffect(() => {
    onScenes?.(new Map(shown.scenes.map((candidate, at) => [candidate.id, starts[at] ?? 0])));
  }, [onScenes, shown.scenes, starts]);

  const goToThread = useRef<() => void>(() => undefined);
  goToThread.current = () => {
    if (!threadMoment) return;
    setDraft(null);
    letGo();
    player.seek(threadMoment.at);
  };
  const focusedThread = thread?.comment.id ?? null;
  const focusRequest = comments?.focusRequest ?? 0;
  useEffect(() => {
    if (focusedThread) goToThread.current();
  }, [focusedThread, focusRequest]);

  const startComment = () => {
    if (!comments?.canComment) return;
    letGo();
    frame.current?.clear();
    comments.onFocus(null);
    if (running) player.pause();
    else if (!player.playback.touched) player.open(index);
    setDraft(emptyDraft);
  };

  const addStroke = (stroke: VideoMarkStroke) => {
    if (!draft || draft.mark.length >= videoMarkLimits.strokes) return;
    const mark = [...draft.mark, stroke];
    setDraft({ ...draft, moment: drawnAt, mark });
    const box = videoMarkBox(mark);
    const canvasSize = videoSize(shown);
    if (box) {
      frame.current?.probe(
        ((box.left + box.right) / 2) * canvasSize.width,
        ((box.top + box.bottom) / 2) * canvasSize.height,
      );
    }
  };

  const undoStroke = () =>
    setDraft((current) => {
      if (!current) return null;
      const mark = current.mark.slice(0, -1);
      return mark.length > 0 ? { ...current, mark } : { ...emptyDraft, moment: current.moment };
    });

  const draftAnchor: DriveVideoAnchor | null = draft
    ? {
        scene: shown.scenes[drawnAt.index]?.id ?? scene.id,
        title: videoSceneName(shown.scenes[drawnAt.index] ?? scene).slice(0, 120),
        seconds: drawnAt.seconds,
        at: drawnAt.at,
        mark: draft.mark,
        ...(draft.element ? { element: draft.element } : {}),
      }
    : null;

  const askAbout = (anchor: DriveVideoAnchor, text: string) => {
    const moment = anchorMoment(anchor, shown, starts);
    const at = moment?.index ?? index;
    const { element } = anchor;
    onAskPolen?.(
      {
        artifactId,
        version,
        targets: [
          anchor.scene,
          videoMomentTarget(anchor.seconds, anchor.mark),
          ...(element ? [elementTarget(anchor.scene, element)] : []),
        ],
        label: t("video.askLabel", { index: at + 1, what: videoTime(moment?.at ?? anchor.at) }),
      },
      text,
    );
    setDraft(null);
    comments?.onFocus(null);
  };

  const openScene = (at: number) => {
    letGo();
    player.open(at);
  };

  const seekTo = (time: number) => {
    letGo();
    player.seek(time);
  };

  const skipTo = (at: number) => {
    if (at < 0 || at >= content.scenes.length) return;
    letGo();
    player.skip(at);
  };

  const describe = (event: SelectedElement): string => {
    const key = elementKey(event);
    if (key) return t(key);
    return event.label.trim() || t("deck.element.other");
  };

  const ask = (targets: string[], what: string) =>
    onAskPolen?.({
      artifactId,
      version,
      targets,
      label: what
        ? t("video.askLabel", { index: index + 1, what: what.slice(0, 80) })
        : t("video.scene", { index: index + 1 }),
    });

  const askElement = (event: SelectedElement) => ask([scene.id, elementTarget(scene.id, event)], describe(event));

  const handleKey = (key: string, shift: boolean, meta: boolean): boolean => {
    if (draft && meta && key.toLowerCase() === "z") {
      undoStroke();
      return true;
    }
    if (draft && key === "Escape") {
      setDraft(null);
      return true;
    }
    if (meta) {
      if (key.toLowerCase() !== "z" || readOnly) return false;
      if (shift) history.redo();
      else history.undo();
      return true;
    }
    if (key === " ") player.toggle();
    else if (key === "ArrowRight" || key === "PageDown") skipTo(index + 1);
    else if (key === "ArrowLeft" || key === "PageUp") skipTo(index - 1);
    else if (key === "c" && comments?.canComment && !draft) startComment();
    else if (key === "Escape" && selected) {
      frame.current?.clear();
      letGo();
    } else if (key === "Enter" && selected?.text && !readOnly) frame.current?.edit(selected.path);
    else return false;
    return true;
  };

  const onFrameEvent = (event: HtmlDeckFrameEvent) => {
    if (event.type === "polen:deck:select") {
      setSelection({ video: shown, event });
      const base = live.content && !held ? live.snapshot() : null;
      if (base) setHeld({ video: shown, base });
    } else if (event.type === "polen:deck:deselect") letGo();
    else if (event.type === "polen:deck:probed") {
      const element = DriveFrameElement.safeParse(event.piece);
      setDraft((current) =>
        current && current.mark.length > 0 ? { ...current, element: element.success ? element.data : null } : current,
      );
    } else if (event.type === "polen:deck:text") {
      const target = shown.scenes[event.index];
      if (readOnly || !target || target.html === event.html) return;
      const next = withSceneHtml(shown, target.id, event.html);
      if (!held) {
        history.apply(next);
        return;
      }
      const written = live.changeFrom(held.base, next);
      if (written) setHeld({ video: next, base: written });
    } else if (event.type === "polen:deck:key") handleKey(event.key, event.shift, event.meta);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("textarea, input, select, [contenteditable]")) return;
    if ((event.key === "Enter" || event.key === " ") && target.closest("button")) return;
    if (handleKey(event.key, event.shiftKey, event.metaKey || event.ctrlKey)) event.preventDefault();
  };

  const { width } = videoSize(shown);
  const scale = canvas.width / width;
  const offset =
    scale > 0
      ? { x: (stage.width - canvas.width) / 2 / scale, y: (stage.height - canvas.height) / 2 / scale }
      : { x: 0, y: 0 };
  const place =
    selected && scale > 0
      ? toolbarPlace({ ...selected.rect, x: selected.rect.x + offset.x, y: selected.rect.y + offset.y }, scale, stage)
      : null;
  const pictureTitle = t("video.sceneOf", { index: index + 1, total: content.scenes.length });
  const canPick = !readOnly && !running && !draft;
  const drawing = draft !== null && !running && !away;

  return (
    <div className="video-editor" role="region" aria-label={title} style={videoRatio(shown)} onKeyDown={onKeyDown}>
      <DownloadNote videoId={artifactId} />
      <div className="video-stage" ref={stage.ref}>
        <div className="video-canvas" ref={canvas.ref} title={canPick ? t("video.editHint") : undefined}>
          <VideoPicture
            video={shown}
            assets={assets}
            player={player}
            editable={!readOnly && !draft}
            title={pictureTitle}
            onEvent={onFrameEvent}
            handle={frame}
          />
          {threadOnScreen && thread ? <VideoInk mark={thread.anchor.mark} size={videoSize(shown)} /> : null}
          {drawing ? (
            <DrawingSheet mark={draft.mark} size={videoSize(shown)} onStroke={addStroke} />
          ) : canPick ? null : (
            <button
              type="button"
              className="video-catcher"
              aria-label={t(running ? "video.pause" : "video.play")}
              onClick={player.toggle}
            />
          )}
        </div>
        {selected && place && (onAskPolen || (selected.text && !readOnly)) ? (
          <div className="html-deck-element-toolbar" role="toolbar" aria-label={describe(selected)} style={place}>
            {selected.text && !readOnly ? (
              <button type="button" className="html-deck-tool" onClick={() => frame.current?.edit(selected.path)}>
                <CursorTextIcon size={14} />
                {t("deck.editText")}
              </button>
            ) : null}
            {onAskPolen ? (
              <button type="button" className="html-deck-tool ask" onClick={() => askElement(selected)}>
                <SparkleIcon size={14} />
                {t("video.askElement")}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {comments && draftAnchor ? (
        <DraftDock
          itemId={comments.item.id}
          place={{ video: draftAnchor }}
          hint={t("video.commentHint")}
          away={away || (running && draft?.moment !== null)}
          onBack={() => player.seek(drawnAt.at)}
          onUndo={undoStroke}
          onClear={() => setDraft((current) => (current ? { ...emptyDraft, moment: current.moment } : null))}
          onSent={() => setDraft(null)}
          onCancel={() => setDraft(null)}
          onAsk={onAskPolen ? (text) => askAbout(draftAnchor, text) : null}
        />
      ) : comments?.cardHere && thread ? (
        <ThreadDock
          key={thread.comment.id}
          comments={comments}
          thread={thread}
          label={`${videoTime(threadMoment?.at ?? thread.anchor.at)} · ${thread.anchor.title}`}
          onAsk={onAskPolen ? (text) => askAbout(thread.anchor, text) : null}
        />
      ) : null}
      <Controls player={player} scenes={content.scenes.length} heard={videoSoundList(shown).length > 0} onOpen={skipTo}>
        {history.canUndo && !readOnly ? (
          <button
            type="button"
            className="video-control"
            aria-label={t("deck.undo")}
            title={t("deck.undo")}
            onClick={history.undo}
          >
            <ArrowUUpLeftIcon size={18} weight="bold" />
          </button>
        ) : null}
        {comments?.canComment && !writing ? (
          <button
            type="button"
            className="btn sm video-comment"
            aria-pressed={draft !== null}
            title={t("video.comment")}
            onClick={() => (draft ? setDraft(null) : startComment())}
          >
            <ChatCircleIcon size={16} weight="bold" />
            <span>{t("video.comment")}</span>
          </button>
        ) : null}
        {onAskPolen && !writing ? (
          <button
            type="button"
            className="btn sm video-ask"
            aria-label={t("video.askScene", { index: index + 1 })}
            title={t("video.askScene", { index: index + 1 })}
            onClick={() => ask([scene.id], videoSceneName(scene))}
          >
            <SparkleIcon size={15} />
            <span>{t("video.askScene", { index: index + 1 })}</span>
          </button>
        ) : null}
      </Controls>
      <Timeline
        video={shown}
        assets={assets}
        player={player}
        making={writing !== null && version === 0}
        writing={writing !== null && version > 0 ? writingId : null}
        changed={changed}
        people={live.people}
        onOpen={openScene}
        onSeek={seekTo}
        marks={marks}
        onMark={(commentId) => {
          setDraft(null);
          comments?.onFocus(commentId === comments.focused ? null : commentId);
        }}
      />
    </div>
  );
}
