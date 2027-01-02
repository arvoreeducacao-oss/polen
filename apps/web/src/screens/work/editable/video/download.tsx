import { GifIcon } from "@phosphor-icons/react";
import { DownloadSimpleIcon, FilmStripIcon, SparkleIcon } from "../../../../components/icons.tsx";
import { parseEditableContent, videoSpec, type VideoRenderFormat } from "@polen/shared";
import { useMemo, useState } from "react";
import { insideApp } from "../../../../lib/give-file.ts";
import { useI18n } from "../../../../lib/i18n.tsx";
import { usePopover } from "../../shared/hooks.ts";
import type { EditableDownloadProps } from "../kind-view.tsx";
import { useVideoDownload, videoDownloads } from "./downloads.ts";
import "./video.css";

const formats = [
  { format: "mp4", Icon: FilmStripIcon, title: "video.downloadMp4", help: "video.downloadMp4Help" },
  { format: "gif", Icon: GifIcon, title: "video.downloadGif", help: "video.downloadGifHelp" },
] as const;

const otherShape = {
  portrait: { ask: "video.askPortrait", title: "video.makePortrait", help: "video.makePortraitHelp" },
  landscape: { ask: "video.askLandscape", title: "video.makeLandscape", help: "video.makeLandscapeHelp" },
} as const;

export default function VideoDownloadMenu({
  layout = "menu",
  artifactId,
  title,
  raw,
  disabled,
  onSend,
}: EditableDownloadProps) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const preparing = useVideoDownload(artifactId)?.state === "preparing";
  const shape = useMemo(() => {
    const video = parseEditableContent(videoSpec, raw);
    return video.ok ? otherShape[video.content.format === "portrait" ? "landscape" : "portrait"] : null;
  }, [raw]);

  const download = (format: VideoRenderFormat) => {
    setOpen(false);
    videoDownloads.whenShown(artifactId, format);
  };

  const ask = async (text: string) => {
    if (!onSend) return;
    setSending(true);
    setFailed(false);
    try {
      await onSend(text);
      setOpen(false);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  const offered = layout === "list" && insideApp() ? [] : formats;
  const rows = (
    <>
      {offered.map(({ format, Icon, title: name, help }) => (
        <button
          key={format}
          type="button"
          className="menu-row tall"
          role="menuitem"
          disabled={disabled || preparing}
          onClick={() => download(format)}
        >
          <Icon size={18} className="menu-icon" />
          <span>
            <span className="menu-title">{t(name)}</span>
            <span className="menu-help">{t(help)}</span>
          </span>
        </button>
      ))}
      {onSend && shape ? (
        <>
          <div className="divider" />
          <button
            type="button"
            className="menu-row tall"
            role="menuitem"
            disabled={sending || disabled}
            onClick={() => void ask(t(shape.ask, { title }))}
          >
            <SparkleIcon size={18} className="menu-icon" />
            <span>
              <span className="menu-title">{t(shape.title)}</span>
              <span className="menu-help">{t(shape.help)}</span>
            </span>
          </button>
        </>
      ) : null}
      {failed ? (
        <p className="menu-help draft-export-failed" role="alert">
          {t("video.askFailed")}
        </p>
      ) : null}
    </>
  );
  if (layout === "list") return rows;
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        type="button"
        className="btn sm p panel-main video-download"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("video.download")}
        title={t("video.download")}
        disabled={disabled || preparing}
        onClick={() => setOpen((value) => !value)}
      >
        <DownloadSimpleIcon size={15} weight="bold" />
        <span className="label-wide">{t("video.download")}</span>
      </button>
      {open ? (
        <div className="pop artifact-menu video-download-menu" role="menu">
          {rows}
        </div>
      ) : null}
    </div>
  );
}
