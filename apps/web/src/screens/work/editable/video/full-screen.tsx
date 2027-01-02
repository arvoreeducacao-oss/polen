import { CornersInIcon } from "../../../../components/icons.tsx";
import { videoSoundList, type HtmlDeckFrameEvent, type Video } from "@polen/shared";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import type { EditablePresenterProps } from "../kind-view.tsx";
import { useEditableImageSource } from "../images.tsx";
import { Controls } from "./controls.tsx";
import { useVideoAssets, VideoPicture, videoRatio } from "./picture.tsx";
import { sceneOpened, started, useVideoPlayer } from "./playback.ts";
import { useVideoSound } from "./sound.ts";
import "./video.css";

const idleMilliseconds = 2500;

export default function VideoFullScreen({ title, content, startTarget, onExit }: EditablePresenterProps<Video>) {
  const { t } = useI18n();
  const assets = useVideoAssets(content);
  const player = useVideoPlayer(content, () => {
    const at = content.scenes.findIndex((scene) => scene.id === startTarget);
    return started(content, sceneOpened(content, at), Date.now());
  });
  useVideoSound(content, player.playback, useEditableImageSource());
  const [awake, setAwake] = useState(0);
  const [idle, setIdle] = useState(false);
  const { running } = player.playback;

  useEffect(() => {
    setIdle(false);
    if (!running) return;
    const timer = setTimeout(() => setIdle(true), idleMilliseconds);
    return () => clearTimeout(timer);
  }, [running, awake]);

  const press = (key: string): boolean => {
    if (key === " " || key === "k") player.toggle();
    else if (key === "ArrowRight") player.skip(player.index + 1);
    else if (key === "ArrowLeft") player.skip(player.index - 1);
    else return false;
    return true;
  };
  const pressed = useRef(press);
  pressed.current = press;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const onButton = event.target instanceof Element && event.target.closest("button") !== null;
      if (event.key === " " && onButton) return;
      if (pressed.current(event.key)) event.preventDefault();
      setAwake((value) => value + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onFrameEvent = (event: HtmlDeckFrameEvent) => {
    if (event.type !== "polen:deck:key") return;
    if (event.key === "Escape") onExit();
    else press(event.key);
  };

  return (
    <div
      className={`video-full${idle ? " idle" : ""}`}
      style={videoRatio(content)}
      onPointerMove={() => setAwake((value) => value + 1)}
    >
      <div className="video-stage">
        <div className="video-canvas">
          <VideoPicture
            video={content}
            assets={assets}
            player={player}
            editable={false}
            title={title}
            onEvent={onFrameEvent}
          />
          <button
            type="button"
            className="video-catcher"
            aria-label={t(running ? "video.pause" : "video.play")}
            onClick={player.toggle}
          />
        </div>
      </div>
      <Controls
        player={player}
        scenes={content.scenes.length}
        heard={videoSoundList(content).length > 0}
        onOpen={player.skip}
      >
        <button
          type="button"
          className="video-control"
          aria-label={t("video.closeFullScreen")}
          title={t("video.closeFullScreen")}
          onClick={onExit}
        >
          <CornersInIcon size={18} weight="bold" />
        </button>
      </Controls>
    </div>
  );
}
