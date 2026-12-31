import {
  htmlDeckLimits,
  videoDeck,
  videoDrawing,
  videoMaterial,
  videoSize,
  type HtmlDeck,
  type HtmlDeckFrameDrawing,
  type HtmlDeckFrameEvent,
  type Video,
} from "@polen/shared";
import { useCallback, useMemo, type CSSProperties, type Ref } from "react";
import {
  DeckFrame,
  useDeckAssets,
  type DeckFrameAssets,
  type DeckFrameHandle,
  type DeckFrameView,
} from "../../../deck/deck-frame.tsx";
import { useFramePainted } from "../../../deck/frame-painted.ts";
import { sceneStill, type Player } from "./playback.ts";

export function useVideoAssets(video: Pick<Video, "css" | "code" | "scenes">): DeckFrameAssets {
  const { css, code, scenes } = video;
  return useDeckAssets(useMemo(() => videoMaterial({ css, code, scenes }), [css, code, scenes]));
}

export function videoRatio(video: Pick<Video, "format">): CSSProperties {
  const { width, height } = videoSize(video);
  return { "--video-ratio": String(width / height) } as CSSProperties;
}

export function VideoPicture({
  video,
  assets,
  player,
  editable,
  title,
  onEvent,
  handle,
}: {
  video: Video;
  assets: DeckFrameAssets;
  player: Player;
  editable: boolean;
  title: string;
  onEvent?: (event: HtmlDeckFrameEvent) => void;
  handle?: Ref<DeckFrameHandle>;
}) {
  const deck = useMemo(() => videoDeck(video), [video]);
  const drawing = useMemo(() => videoDrawing(video), [video]);
  const { painted, notice } = useFramePainted();
  const hear = useCallback(
    (event: HtmlDeckFrameEvent) => {
      notice(event);
      onEvent?.(event);
    },
    [notice, onEvent],
  );
  const { index, clock, playback } = player;
  const entrance = video.scenes[index]?.transition ?? "none";
  const transition = playback.moved && entrance !== "none" ? entrance : null;
  const view = useMemo<DeckFrameView>(
    () => ({
      index,
      step: htmlDeckLimits.steps,
      play: clock.running,
      mode: "slide",
      editable: editable && !clock.running,
      badges: false,
      transition: transition ? { name: transition, direction: "forward" } : null,
      clock,
    }),
    [index, clock, editable, transition],
  );
  return (
    <DeckFrame
      deck={deck}
      view={view}
      assets={assets}
      title={title}
      size={videoSize(video)}
      drawing={drawing}
      className={painted ? "video-frame" : "video-frame waiting"}
      onEvent={hear}
      {...(handle ? { handle } : {})}
    />
  );
}

const noTimes: readonly number[] = [];

function SceneFrame({
  video,
  at,
  times = noTimes,
  assets,
  title,
  className = "video-frame",
  onEvent,
}: {
  video: Video;
  at: number;
  times?: readonly number[];
  assets: DeckFrameAssets;
  title: string;
  className?: string;
  onEvent?: (event: HtmlDeckFrameEvent) => void;
}) {
  const { css, format } = video;
  const { id, html, seconds } = video.scenes[at] ?? { id: "", html: "", seconds: 0 };
  const deck = useMemo<HtmlDeck>(
    () => ({ schemaVersion: 1, css, slides: [{ id, html, notes: "", transition: "none" }] }),
    [css, id, html],
  );
  const drawn = videoDrawing(video, at);
  const key = drawn ? JSON.stringify(drawn) : "";
  const drawing = useMemo(() => (key ? (JSON.parse(key) as HtmlDeckFrameDrawing) : null), [key]);
  const view = useMemo<DeckFrameView>(
    () => ({
      index: 0,
      step: htmlDeckLimits.steps,
      play: false,
      mode: "slide",
      editable: false,
      badges: false,
      transition: null,
      ...(times.length > 0
        ? { strip: times }
        : { clock: { at: sceneStill({ seconds }) * 1000, running: false, since: 0 } }),
    }),
    [seconds, times],
  );
  return (
    <DeckFrame
      deck={deck}
      view={view}
      assets={assets}
      title={title}
      size={videoSize({ format })}
      drawing={drawing}
      className={className}
      thumbnail
      {...(onEvent ? { onEvent } : {})}
    />
  );
}

export function SceneStill(props: Omit<Parameters<typeof SceneFrame>[0], "times">) {
  return <SceneFrame {...props} />;
}

export function SceneStrip(props: Omit<Parameters<typeof SceneFrame>[0], "times"> & { times: readonly number[] }) {
  return <SceneFrame {...props} />;
}
