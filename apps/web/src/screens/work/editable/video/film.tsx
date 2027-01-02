import { ChatCircleIcon, CornersInIcon, CornersOutIcon, FilmStripIcon } from "../../../../components/icons.tsx";
import { videoMarkLimits, type DriveFilmAnchor, type VideoMarkStroke } from "@polen/shared";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { EmptyState } from "../../../../components/states.tsx";
import { useI18n } from "../../../../lib/i18n.tsx";
import { pinAuthorOf } from "../design/frame-comments.tsx";
import { DraftDock, ThreadDock } from "./comment-dock.tsx";
import { MuteButton, PlayButton, PlayTime } from "./controls.tsx";
import { nextRate, useFilmPlayer, type FilmPlayer, type FilmShape } from "./film-player.ts";
import { DrawingSheet, VideoInk } from "./ink.tsx";
import { useMuted } from "./sound.ts";
import { videoTime } from "./time.ts";
import { apart, clipHeight } from "./timeline-scale.ts";
import { CommentMark, markGap, Playhead, Ruler, timeAt, useRoom, type PlacedMark } from "./timeline.tsx";
import { sameMoment, type FilmComments } from "./video-comments.ts";
import "./video.css";

const skipSeconds = 5;
const reelFrames = { least: 3, most: 20 };

type FilmDraft = { at: number | null; mark: DriveFilmAnchor["mark"] };
type PhoneVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

export function reelCount(room: number, shape: Pick<FilmShape, "width" | "height">): number {
  const fitting = Math.round(room / (clipHeight * (shape.width / shape.height)));
  return Math.max(reelFrames.least, Math.min(reelFrames.most, fitting));
}

function heardOnce(video: HTMLVideoElement, event: "loadeddata" | "seeked"): Promise<void> {
  return new Promise((resolve, reject) => {
    video.addEventListener(event, () => resolve(), { once: true });
    video.addEventListener("error", () => reject(new Error("film_unreadable")), { once: true });
  });
}

function FilmReel({ url, shape, count }: { url: string; shape: FilmShape; count: number }) {
  const reel = useRef<HTMLDivElement>(null);
  const { total } = shape;
  useEffect(() => {
    const frames = Array.from(reel.current?.querySelectorAll("canvas") ?? []);
    const probe = document.createElement("video");
    let stopped = false;
    probe.muted = true;
    probe.playsInline = true;
    probe.preload = "auto";
    const draw = async () => {
      const loaded = heardOnce(probe, "loadeddata");
      probe.src = url;
      await loaded;
      for (const [index, frame] of frames.entries()) {
        if (stopped) return;
        const shown = heardOnce(probe, "seeked");
        probe.currentTime = ((index + 0.5) / frames.length) * total;
        await shown;
        frame.getContext("2d")?.drawImage(probe, 0, 0, frame.width, frame.height);
      }
    };
    void draw().catch(() => undefined);
    return () => {
      stopped = true;
      probe.removeAttribute("src");
      probe.load();
    };
  }, [url, total, count]);
  const height = clipHeight * 2;
  const width = Math.round((height * shape.width) / shape.height);
  return (
    <div className="film-reel" ref={reel}>
      {Array.from({ length: count }, (_, index) => (
        <canvas key={index} width={width} height={height} />
      ))}
    </div>
  );
}

function FilmTimeline({
  url,
  player,
  shape,
  marks,
  onMark,
}: {
  url: string;
  player: FilmPlayer;
  shape: FilmShape;
  marks: readonly PlacedMark[];
  onMark: (commentId: string) => void;
}) {
  const { t } = useI18n();
  const strip = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const room = useRoom(strip)?.room ?? 0;
  const [count, setCount] = useState<number | null>(null);
  if (count === null && room > 0) setCount(reelCount(room, shape));
  const perSecond = room > 0 ? room / shape.total : null;
  const places = perSecond
    ? apart(
        marks.map((mark) => mark.at * perSecond),
        markGap,
        room - markGap,
      )
    : [];
  const scrub = (event: PointerEvent) => {
    if (perSecond) player.seek(timeAt(track.current, event.clientX, perSecond));
  };
  return (
    <div className={`video-timeline${marks.length > 0 ? " marked" : ""}`}>
      <div className="video-strip" ref={strip}>
        <div className="video-track" ref={track}>
          {perSecond ? <Ruler total={shape.total} perSecond={perSecond} scrub={scrub} /> : null}
          {perSecond && marks.length > 0 ? (
            <div className="video-marks" role="group" aria-label={t("video.comments")}>
              {marks.map((mark, index) => (
                <CommentMark key={mark.commentId} mark={mark} left={places[index]} onOpen={onMark} />
              ))}
            </div>
          ) : null}
          <div
            className="film-track"
            aria-hidden="true"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              scrub(event);
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event);
            }}
          >
            {count === null ? null : <FilmReel url={url} shape={shape} count={count} />}
          </div>
          {perSecond ? <Playhead player={player} perSecond={perSecond} strip={strip} scrub={scrub} /> : null}
        </div>
      </div>
    </div>
  );
}

function useFullScreen(root: RefObject<HTMLElement | null>, video: RefObject<HTMLVideoElement | null>) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const read = () => setFull(root.current !== null && document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", read);
    return () => document.removeEventListener("fullscreenchange", read);
  }, [root]);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else if (document.fullscreenEnabled) void root.current?.requestFullscreen().catch(() => undefined);
    else (video.current as PhoneVideo | null)?.webkitEnterFullscreen?.();
  };
  return { full, toggle };
}

export function Film({ url, name, comments }: { url: string; name: string; comments: FilmComments | null }) {
  const { t, number } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const player = useFilmPlayer(video);
  const screen = useFullScreen(root, video);
  const muted = useMuted();
  const [rate, setRate] = useState(1);
  const [broken, setBroken] = useState(false);
  const [draft, setDraft] = useState<FilmDraft | null>(null);
  const { shape, at } = player;
  const { running } = player.playback;

  useEffect(() => {
    if (video.current) video.current.muted = muted;
  }, [muted]);
  useEffect(() => {
    if (video.current) video.current.playbackRate = rate;
  }, [rate]);

  const anchor: DriveFilmAnchor | null = draft ? { at: draft.at ?? at, mark: draft.mark } : null;
  const away = anchor !== null && (running ? draft?.at !== null : !sameMoment(anchor, { at }));
  const drawing = anchor !== null && !running && !away;
  const thread = comments?.threads.find(({ comment }) => comment.id === comments.focused) ?? null;
  const threadOnScreen = thread !== null && !draft && !running && sameMoment(thread.anchor, { at });
  const marks: PlacedMark[] = useMemo(
    () =>
      (comments?.threads ?? []).map((entry) => ({
        commentId: entry.comment.id,
        at: entry.anchor.at,
        author: pinAuthorOf(entry.comment),
        on: entry.comment.id === comments?.focused,
      })),
    [comments?.threads, comments?.focused],
  );

  const goToThread = useRef<() => void>(() => undefined);
  goToThread.current = () => {
    if (!thread) return;
    setDraft(null);
    player.seek(thread.anchor.at);
  };
  const focusedThread = thread?.comment.id ?? null;
  const focusRequest = comments?.focusRequest ?? 0;
  useEffect(() => {
    if (focusedThread) goToThread.current();
  }, [focusedThread, focusRequest]);

  const startComment = () => {
    if (!comments?.canComment) return;
    player.pause();
    comments.onFocus(null);
    setDraft({ at: null, mark: [] });
  };
  const closeDraft = () => {
    setDraft(null);
    root.current?.focus({ preventScroll: true });
  };
  const addStroke = (stroke: VideoMarkStroke) => {
    if (!anchor || anchor.mark.length >= videoMarkLimits.strokes) return;
    setDraft({ at: anchor.at, mark: [...anchor.mark, stroke] });
  };
  const undoStroke = () => setDraft((current) => (current ? { ...current, mark: current.mark.slice(0, -1) } : null));

  const press = (key: string, meta: boolean): boolean => {
    if (draft && meta && key.toLowerCase() === "z") undoStroke();
    else if (meta) return false;
    else if (draft && key === "Escape") closeDraft();
    else if (key === " " || key === "k") player.toggle();
    else if (key === "ArrowRight") player.seek(player.time() + skipSeconds);
    else if (key === "ArrowLeft") player.seek(player.time() - skipSeconds);
    else if (key === "c" && comments?.canComment && !draft) startComment();
    else return false;
    return true;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("textarea, input, select, [contenteditable]")) return;
    if ((event.key === "Enter" || event.key === " ") && target.closest("button")) return;
    if (press(event.key, event.metaKey || event.ctrlKey)) event.preventDefault();
  };

  if (broken) return <EmptyState icon={<FilmStripIcon size={24} />} title={t("video.cannotPlay")} />;

  const screenLabel = t(screen.full ? "video.closeFullScreen" : "video.fullScreen");
  const rateLabel = t("video.speed", { rate: number(rate) });
  return (
    <div
      className="video-editor film"
      role="region"
      tabIndex={-1}
      aria-label={t("drive.item.videoLabel", { name })}
      style={shape ? ({ "--video-ratio": String(shape.width / shape.height) } as CSSProperties) : undefined}
      ref={root}
      onKeyDown={onKeyDown}
    >
      <div className="video-stage">
        <div className="video-canvas">
          <video
            ref={video}
            className="film-picture"
            src={url}
            playsInline
            preload="auto"
            onClick={player.toggle}
            onError={() => setBroken(true)}
            {...player.heard}
          />
          {shape && threadOnScreen ? <VideoInk mark={thread.anchor.mark} size={shape} /> : null}
          {shape && drawing ? <DrawingSheet mark={anchor.mark} size={shape} onStroke={addStroke} /> : null}
        </div>
      </div>
      {comments && anchor ? (
        <DraftDock
          itemId={comments.item.id}
          place={{ film: anchor }}
          hint={t("video.filmHint")}
          away={away}
          onBack={() => player.seek(anchor.at)}
          onUndo={undoStroke}
          onClear={() => setDraft({ at: anchor.at, mark: [] })}
          onSent={closeDraft}
          onCancel={closeDraft}
          onAsk={null}
        />
      ) : comments?.cardHere && thread ? (
        <ThreadDock
          key={thread.comment.id}
          comments={comments}
          thread={thread}
          label={videoTime(thread.anchor.at)}
          onAsk={null}
        />
      ) : null}
      <div className="video-controls">
        <PlayButton running={running} onToggle={player.toggle} />
        <PlayTime player={player} />
        <MuteButton />
        <button
          type="button"
          className="video-control film-rate"
          aria-label={rateLabel}
          title={rateLabel}
          onClick={() => setRate(nextRate(rate))}
        >
          {number(rate)}×
        </button>
        <span className="sp" />
        {comments?.canComment ? (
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
        <button
          type="button"
          className="video-control"
          aria-label={screenLabel}
          title={screenLabel}
          onClick={screen.toggle}
        >
          {screen.full ? <CornersInIcon size={18} weight="bold" /> : <CornersOutIcon size={18} weight="bold" />}
        </button>
      </div>
      {shape && shape.total > 0 ? (
        <FilmTimeline
          url={url}
          player={player}
          shape={shape}
          marks={marks}
          onMark={(commentId) => {
            setDraft(null);
            comments?.onFocus(commentId === comments.focused ? null : commentId);
          }}
        />
      ) : null}
    </div>
  );
}
