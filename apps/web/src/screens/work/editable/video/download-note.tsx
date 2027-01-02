import { XIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, WarningCircleIcon } from "../../../../components/icons.tsx";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../../../lib/i18n.tsx";
import { useVideoDownload, videoDownloads, type VideoDownloadProblem } from "./downloads.ts";

const problemText: Record<VideoDownloadProblem, MessageKey> = {
  missing_picture: "video.missingPicture",
  cloud_only: "video.cloudOnly",
  busy: "video.busy",
  offline: "video.offline",
  not_recorded: "video.notReady",
};

export function DownloadNote({ videoId }: { videoId: string }) {
  const { t } = useI18n();
  const download = useVideoDownload(videoId);
  if (!download) return null;
  const format = download.format.toUpperCase();
  const close = (
    <button
      type="button"
      className="video-control"
      aria-label={t("common.close")}
      title={t("common.close")}
      onClick={() => videoDownloads.close(videoId)}
    >
      <XIcon size={16} weight="bold" />
    </button>
  );
  if (download.state === "preparing") {
    const percent = Math.round(download.percent);
    const label = t("video.preparing", { format });
    return (
      <div className="video-note">
        <span className="video-note-text" role="status">
          {label}
        </span>
        <span
          className="video-note-bar"
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <i style={{ width: `${percent}%` }} />
        </span>
        <span className="video-note-percent" aria-hidden="true">
          {percent}%
        </span>
        <button type="button" className="btn sm" onClick={() => videoDownloads.cancel(videoId)}>
          {t("common.cancel")}
        </button>
      </div>
    );
  }
  if (download.state === "ready") {
    return (
      <div className="video-note">
        <CheckCircleIcon size={18} weight="bold" className="video-note-ok" />
        <span className="video-note-text wide" role="status">
          {t("video.ready", { format })}
        </span>
        <a className="btn sm" href={download.url ?? undefined} download>
          {t("video.download")}
        </a>
        {close}
      </div>
    );
  }
  return (
    <div className="video-note">
      <WarningCircleIcon size={18} weight="bold" className="video-note-bad" />
      <span className="video-note-text wide" role="alert">
        {t(problemText[download.problem ?? "not_recorded"], { format })}
      </span>
      {download.problem === "cloud_only" ? null : (
        <button type="button" className="btn sm" onClick={() => void videoDownloads.start(videoId, download.format)}>
          {t("common.retry")}
        </button>
      )}
      {close}
    </div>
  );
}
