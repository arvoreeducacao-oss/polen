import {
  MagnifyingGlassMinusIcon,
  MagnifyingGlassPlusIcon,
  MicrophoneIcon,
  MusicNotesIcon,
  WaveformIcon,
} from "../../../../components/icons.tsx";
import {
  placedSounds,
  sceneStarts,
  videoSceneName,
  videoSize,
  videoSoundKinds,
  type PlacedSound,
  type Video,
  type VideoScene,
} from "@polen/shared";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import type { DeckFrameAssets } from "../../../deck/deck-frame.tsx";
import { ThumbPeople, usePersonName } from "../../../slides/editor/deck-people.tsx";
import { PinFace, type FramePinAuthor } from "../design/frame-comments.tsx";
import type { ChangePhase } from "../../motion/change-highlight.ts";
import type { DeckPerson } from "../presentation/deck-presence.ts";
import { useFrames, type Player, type PlayerClock } from "./playback.ts";
import { videoTime } from "./time.ts";
import { SceneStill, SceneStrip } from "./picture.tsx";
import { apart, clipHeight, frameTimes, rulerMarks, rulerTick, timelineScale } from "./timeline-scale.ts";

const keyStep = 0.5;
const zoomStep = 1.5;
const listedUnder = 440;
const edge = 12;
export const markGap = 26;

export type PlacedMark = { commentId: string; at: number; author: FramePinAuthor; on: boolean };
export type TimelineMark = PlacedMark & { scene: string };

export function CommentMark({
  mark,
  left,
  onOpen,
}: {
  mark: PlacedMark;
  left?: number | undefined;
  onOpen: (commentId: string) => void;
}) {
  const { t } = useI18n();
  const label = t("video.commentBy", { name: mark.author.name, time: videoTime(mark.at) });
  return (
    <button
      type="button"
      className={`video-comment-mark${mark.on ? " on" : ""}`}
      style={left === undefined ? undefined : { left }}
      aria-label={label}
      aria-pressed={mark.on}
      title={label}
      onClick={() => onOpen(mark.commentId)}
    >
      <PinFace author={mark.author} />
    </button>
  );
}

export function timeAt(track: HTMLElement | null, clientX: number, perSecond: number): number {
  return track ? (clientX - track.getBoundingClientRect().left) / perSecond : 0;
}

export function Playhead({
  player,
  perSecond,
  strip,
  scrub,
}: {
  player: PlayerClock;
  perSecond: number;
  strip: RefObject<HTMLDivElement | null>;
  scrub: (event: PointerEvent) => void;
}) {
  const { t } = useI18n();
  const handle = useRef<HTMLDivElement>(null);
  const { running } = player.playback;

  const place = useCallback(() => {
    const node = handle.current;
    const track = strip.current;
    if (!node || !track) return;
    const x = player.time() * perSecond;
    node.style.transform = `translateX(${x}px)`;
    if (!running) return;
    const shown = x + edge - track.scrollLeft;
    if (shown > track.clientWidth - 24 || shown < 0) track.scrollLeft = Math.max(0, x - 24);
  }, [player, perSecond, running, strip]);
  useFrames(running, place);

  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -keyStep, ArrowDown: -keyStep, ArrowRight: keyStep, ArrowUp: keyStep }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    player.seek(player.time() + step);
  };
  const time = player.time();
  return (
    <div
      ref={handle}
      className="video-playhead"
      role="slider"
      tabIndex={0}
      aria-label={t("video.position")}
      aria-valuemin={0}
      aria-valuemax={player.total}
      aria-valuenow={Math.round(time * 10) / 10}
      aria-valuetext={videoTime(time)}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        scrub(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event);
      }}
    />
  );
}

export function Ruler({
  total,
  perSecond,
  scrub,
}: {
  total: number;
  perSecond: number;
  scrub: (event: PointerEvent) => void;
}) {
  const marks = useMemo(() => rulerMarks(total, perSecond), [total, perSecond]);
  return (
    <div
      className="video-ruler"
      aria-hidden="true"
      style={{ "--tick": `${rulerTick(perSecond) * perSecond}px` } as CSSProperties}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        scrub(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event);
      }}
    >
      {marks.map((at) => (
        <span key={at} style={{ left: at * perSecond }}>
          {videoTime(at)}
        </span>
      ))}
    </div>
  );
}

function SceneClip({
  video,
  scene,
  index,
  assets,
  perSecond,
  current,
  writing,
  changed,
  people,
  marks,
  onOpen,
  onMark,
}: {
  video: Video;
  scene: VideoScene;
  index: number;
  assets: DeckFrameAssets;
  perSecond: number | null;
  current: boolean;
  writing: boolean;
  changed: ChangePhase | null;
  people: readonly DeckPerson[];
  marks: readonly TimelineMark[];
  onOpen: (event: MouseEvent) => void;
  onMark: (commentId: string) => void;
}) {
  const { t, number } = useI18n();
  const nameOf = usePersonName();
  const name = videoSceneName(scene) || t("video.scene", { index: index + 1 });
  const seconds = number(Math.round(scene.seconds * 10) / 10);
  const plainLabel = t("video.sceneLabel", { index: index + 1, name, seconds });
  const label =
    people.length > 0
      ? t("slides.editor.peopleOnSlide", { label: plainLabel, names: people.map(nameOf).join(", ") })
      : plainLabel;
  const classes = [
    "video-scene",
    current ? "current" : "",
    writing ? "writing" : "",
    changed ? `changed ${changed}` : "",
  ];
  const { width, height } = videoSize(video);
  const ratio = width / height;
  const clip = perSecond === null ? 0 : scene.seconds * perSecond;
  const times = useMemo(() => (clip > 0 ? frameTimes(scene.seconds, clip, ratio) : []), [scene.seconds, clip, ratio]);
  return (
    <li className={classes.filter(Boolean).join(" ")} style={clip > 0 ? { width: clip } : undefined}>
      <div className="video-scene-box">
        {times.length > 0 ? (
          <div className="video-scene-strip" style={{ width: times.length * clipHeight * ratio }}>
            <SceneStrip video={video} at={index} times={times} assets={assets} title={plainLabel} />
          </div>
        ) : (
          <div className="video-scene-picture">
            <SceneStill video={video} at={index} assets={assets} title={plainLabel} />
          </div>
        )}
        <ThumbPeople people={people} />
      </div>
      <p className="video-scene-name" title={name}>
        <b>{name}</b>
        <span>{t("video.sceneSeconds", { seconds })}</span>
      </p>
      <button
        type="button"
        className="video-scene-open"
        aria-label={label}
        aria-current={current ? "true" : undefined}
        onClick={onOpen}
      />
      {perSecond === null && marks.length > 0 ? (
        <span className="video-scene-marks">
          {marks.map((mark) => (
            <CommentMark key={mark.commentId} mark={mark} onOpen={onMark} />
          ))}
        </span>
      ) : null}
    </li>
  );
}

const soundIcons = { voice: MicrophoneIcon, music: MusicNotesIcon, effect: WaveformIcon };

function SoundClips({
  sounds,
  perSecond,
  onSeek,
}: {
  sounds: readonly PlacedSound[];
  perSecond: number;
  onSeek: (time: number) => void;
}) {
  const { t } = useI18n();
  const rows = videoSoundKinds
    .map((kind) => sounds.filter((sound) => sound.kind === kind))
    .filter((row) => row.length > 0);
  return (
    <div className="video-sounds" role="group" aria-label={t("video.sounds")}>
      {rows.map((row) => (
        <div className="video-sound-row" key={row[0]?.kind}>
          {row.map((sound) => {
            const Icon = soundIcons[sound.kind];
            const what = sound.label || t(`video.sound.${sound.kind}`);
            const label = t("video.soundAt", { what, time: videoTime(sound.start) });
            return (
              <button
                key={sound.id}
                type="button"
                className={`video-sound ${sound.kind}`}
                style={{ left: sound.start * perSecond, width: Math.max(4, sound.seconds * perSecond - 2) }}
                aria-label={label}
                title={label}
                onClick={() => onSeek(sound.start)}
              >
                <Icon size={12} weight="bold" />
                <span>{what}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function useRoom(node: RefObject<HTMLElement | null>): { room: number; listed: boolean } | null {
  const [size, setSize] = useState<{ room: number; listed: boolean } | null>(null);
  useLayoutEffect(() => {
    const strip = node.current;
    const editor = strip?.closest(".video-editor");
    if (!strip || !editor) return;
    const read = () => {
      const next = { room: strip.clientWidth - edge * 2, listed: editor.clientWidth <= listedUnder };
      setSize((now) => (now && now.room === next.room && now.listed === next.listed ? now : next));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(editor);
    return () => observer.disconnect();
  }, [node]);
  return size;
}

export function Timeline({
  video,
  assets,
  player,
  making,
  writing,
  changed,
  people,
  marks,
  onOpen,
  onSeek,
  onMark,
}: {
  video: Video;
  assets: DeckFrameAssets;
  player: Player;
  making: boolean;
  writing: string | null;
  changed: { targets: readonly string[]; phase: ChangePhase } | null;
  people: readonly DeckPerson[];
  marks: readonly TimelineMark[];
  onOpen: (index: number) => void;
  onSeek: (time: number) => void;
  onMark: (commentId: string) => void;
}) {
  const { t } = useI18n();
  const strip = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const size = useRoom(strip);
  const { index } = player;
  const { width, height } = videoSize(video);
  const scale =
    size && !size.listed && size.room > 0
      ? timelineScale({
          room: size.room,
          lengths: video.scenes.map((scene) => scene.seconds),
          ratio: width / height,
          zoom,
        })
      : null;
  const perSecond = scale?.perSecond ?? null;

  const held = useRef<number | null>(null);
  const zoomTo = useCallback((change: number, most: number, clientX?: number) => {
    const node = strip.current;
    if (node) held.current = clientX === undefined ? node.clientWidth / 2 : clientX - node.getBoundingClientRect().left;
    setZoom((now) => Math.max(1, Math.min(most, Math.min(most, now) * change)));
  }, []);
  const before = useRef(perSecond);
  useLayoutEffect(() => {
    const node = strip.current;
    const was = before.current;
    before.current = perSecond;
    const x = held.current;
    if (!node || !perSecond || !was || was === perSecond || x === null) return;
    held.current = null;
    node.scrollLeft = ((node.scrollLeft + x - edge) / was) * perSecond + edge - x;
  }, [perSecond]);

  const most = scale?.mostZoom ?? 1;
  useEffect(() => {
    const node = strip.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(Math.exp(-event.deltaY * 0.01), most, event.clientX);
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [most, zoomTo]);

  const starts = useMemo(() => sceneStarts(video), [video]);
  const sounds = useMemo(() => placedSounds(video), [video]);
  const start = starts[index] ?? 0;
  const length = video.scenes[index]?.seconds ?? 0;
  useEffect(() => {
    const node = strip.current;
    if (!node || !perSecond || node.scrollWidth <= node.clientWidth) return;
    const from = start * perSecond;
    const to = (start + length) * perSecond + edge * 2;
    if (from < node.scrollLeft) node.scrollLeft = from;
    else if (to > node.scrollLeft + node.clientWidth) node.scrollLeft = Math.min(from, to - node.clientWidth);
  }, [start, length, perSecond]);

  const places = scale
    ? apart(
        marks.map((mark) => mark.at * scale.perSecond),
        markGap,
        scale.width - markGap,
      )
    : [];

  const scrub = (event: PointerEvent) => {
    if (perSecond) onSeek(timeAt(track.current, event.clientX, perSecond));
  };
  const openClip = (at: number, event: MouseEvent) => {
    if (perSecond && event.detail > 0) onSeek(timeAt(track.current, event.clientX, perSecond));
    else onOpen(at);
  };

  return (
    <div className={`video-timeline${scale && marks.length > 0 ? " marked" : ""}`}>
      <div className="video-strip" ref={strip}>
        <div className="video-track" ref={track} style={scale && !making ? { width: scale.width } : undefined}>
          {scale ? <Ruler total={player.total} perSecond={scale.perSecond} scrub={scrub} /> : null}
          {scale && marks.length > 0 ? (
            <div className="video-marks" role="group" aria-label={t("video.comments")}>
              {marks.map((mark, at) => (
                <CommentMark key={mark.commentId} mark={mark} left={places[at]} onOpen={onMark} />
              ))}
            </div>
          ) : null}
          <ol className="video-scenes" aria-label={t("video.scenes")}>
            {video.scenes.map((scene, at) => (
              <SceneClip
                key={scene.id}
                video={video}
                scene={scene}
                index={at}
                assets={assets}
                perSecond={perSecond}
                current={at === index}
                writing={scene.id === writing}
                changed={changed?.targets.includes(scene.id) ? changed.phase : null}
                people={people.filter((person) => person.slideId === scene.id)}
                marks={marks.filter((mark) => mark.scene === scene.id)}
                onOpen={(event) => openClip(at, event)}
                onMark={onMark}
              />
            ))}
            {making ? (
              <li className="video-scene making">
                <div className="video-scene-box">{t("video.making")}</div>
                <p className="video-scene-name">
                  <b>{t("video.scene", { index: video.scenes.length + 1 })}</b>
                </p>
              </li>
            ) : null}
          </ol>
          {scale && sounds.length > 0 ? (
            <SoundClips sounds={sounds} perSecond={scale.perSecond} onSeek={onSeek} />
          ) : null}
          {scale ? <Playhead player={player} perSecond={scale.perSecond} strip={strip} scrub={scrub} /> : null}
        </div>
      </div>
      {scale && scale.mostZoom > 1.05 ? (
        <div className="video-zoom">
          <button
            type="button"
            className="video-control"
            aria-label={t("video.zoomOut")}
            title={t("video.zoomOut")}
            disabled={scale.zoom <= 1}
            onClick={() => zoomTo(1 / zoomStep, scale.mostZoom)}
          >
            <MagnifyingGlassMinusIcon size={16} weight="bold" />
          </button>
          <button
            type="button"
            className="video-control"
            aria-label={t("video.zoomIn")}
            title={t("video.zoomIn")}
            disabled={scale.zoom >= scale.mostZoom - 0.001}
            onClick={() => zoomTo(zoomStep, scale.mostZoom)}
          >
            <MagnifyingGlassPlusIcon size={16} weight="bold" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
