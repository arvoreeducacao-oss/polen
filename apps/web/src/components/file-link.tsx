import { PauseIcon, PlayIcon } from "@phosphor-icons/react";
import { DownloadSimpleIcon } from "./icons.tsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../lib/i18n.tsx";
import { videoTime } from "../screens/work/editable/video/time.ts";

export function isSound(response: Pick<Response, "headers">): boolean {
  return /filename="[^"]*\.mp3"/i.test(response.headers.get("content-disposition") ?? "");
}

export function FileLink({ source, children }: { source: string; children: ReactNode }) {
  const { t } = useI18n();
  const audio = useRef<HTMLAudioElement>(null);
  const [sound, setSound] = useState<string | null>(null);
  const [length, setLength] = useState<number | null>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const leaving = new AbortController();
    let url: string | null = null;
    void fetch(source, { signal: leaving.signal })
      .then(async (response) => {
        if (!response.ok || !isSound(response)) return leaving.abort();
        const bytes = await response.blob();
        if (leaving.signal.aborted) return;
        url = URL.createObjectURL(bytes.slice(0, bytes.size, "audio/mpeg"));
        setSound(url);
      })
      .catch(() => undefined);
    return () => {
      leaving.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [source]);

  const toggle = () => {
    const element = audio.current;
    if (!element) return;
    if (element.paused) void element.play().catch(() => undefined);
    else element.pause();
  };

  const player = sound ? (
    <audio
      ref={audio}
      src={sound}
      preload="metadata"
      onLoadedMetadata={(event) => setLength(event.currentTarget.duration)}
      onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
      onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onError={() => setSound(null)}
    />
  ) : null;

  if (length === null || !sound) {
    return (
      <>
        <a href={source} download data-el="file-link">
          {children}
        </a>
        {player}
      </>
    );
  }
  return (
    <span className="sound-link">
      <button type="button" onClick={toggle} aria-label={playing ? t("video.pause") : t("video.play")}>
        {playing ? <PauseIcon size={14} weight="fill" /> : <PlayIcon size={14} weight="fill" />}
      </button>
      <span className="name">{children}</span>
      <span className="time">{playing || at > 0 ? `${videoTime(at)} / ${videoTime(length)}` : videoTime(length)}</span>
      <a href={source} download aria-label={t("files.download")} title={t("files.download")}>
        <DownloadSimpleIcon size={16} />
      </a>
      {player}
    </span>
  );
}
