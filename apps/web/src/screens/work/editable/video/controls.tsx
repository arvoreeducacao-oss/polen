import { PauseIcon, PlayIcon, SkipBackIcon, SkipForwardIcon } from "@phosphor-icons/react";
import { SpeakerHighIcon, SpeakerSlashIcon } from "../../../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { useFrames, type Player, type PlayerClock } from "./playback.ts";
import { toggleMuted, useMuted } from "./sound.ts";
import { videoTime } from "./time.ts";

export function PlayTime({ player }: { player: PlayerClock }) {
  const [shown, setShown] = useState("0:00");
  useFrames(player.playback.running, () => setShown(videoTime(player.time())));
  return (
    <span className="video-time">
      {shown} <span>/ {videoTime(player.total)}</span>
    </span>
  );
}

export function MuteButton() {
  const { t } = useI18n();
  const muted = useMuted();
  const label = t(muted ? "video.unmute" : "video.mute");
  return (
    <button type="button" className="video-control" aria-label={label} title={label} onClick={toggleMuted}>
      {muted ? <SpeakerSlashIcon size={18} weight="bold" /> : <SpeakerHighIcon size={18} weight="bold" />}
    </button>
  );
}

export function PlayButton({ running, onToggle }: { running: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  const label = t(running ? "video.pause" : "video.play");
  return (
    <button type="button" className="video-control go" aria-label={label} title={label} onClick={onToggle}>
      {running ? <PauseIcon size={18} weight="fill" /> : <PlayIcon size={18} weight="fill" />}
    </button>
  );
}

export function Controls({
  player,
  scenes,
  heard,
  onOpen,
  children = null,
}: {
  player: Player;
  scenes: number;
  heard: boolean;
  onOpen: (index: number) => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const { index, playback } = player;
  return (
    <div className="video-controls">
      <button
        type="button"
        className="video-control"
        aria-label={t("video.previousScene")}
        title={t("video.previousScene")}
        disabled={index === 0}
        onClick={() => onOpen(index - 1)}
      >
        <SkipBackIcon size={18} weight="bold" />
      </button>
      <PlayButton running={playback.running} onToggle={player.toggle} />
      <button
        type="button"
        className="video-control"
        aria-label={t("video.nextScene")}
        title={t("video.nextScene")}
        disabled={index >= scenes - 1}
        onClick={() => onOpen(index + 1)}
      >
        <SkipForwardIcon size={18} weight="bold" />
      </button>
      <PlayTime player={player} />
      {heard ? <MuteButton /> : null}
      <span className="sp" />
      {children}
    </div>
  );
}
