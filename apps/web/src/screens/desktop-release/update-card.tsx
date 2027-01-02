import { XIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, DownloadSimpleIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { Link } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import {
  desktopVersionSectionId,
  dismissUpdate,
  dismissedUpdate,
  runningDesktop,
  updateOffer,
  useLatestDesktopRelease,
  useUpdateDownloads,
  type RunningDesktop,
} from "./release.ts";
import { RichText } from "./rich-text.tsx";
import { UpdateDownloadLinks } from "./update-links.tsx";
import "./desktop-release.css";

function DownloadingText({ running }: { running: RunningDesktop }) {
  const { t } = useI18n();
  if (running.platform === "mac") {
    return (
      <RichText
        template={t("desktopUpdate.downloading.mac")}
        parts={{ strong: <strong>{t("desktopUpdate.downloading.macStrong")}</strong> }}
      />
    );
  }
  return (
    <>{t(running.platform === "windows" ? "desktopUpdate.downloading.windows" : "desktopUpdate.downloading.linux")}</>
  );
}

export function DesktopUpdateCard({ collapsed }: { collapsed: boolean }) {
  const { t } = useI18n();
  const running = runningDesktop();
  const release = useLatestDesktopRelease(running !== null);
  const [dismissed, setDismissed] = useState(dismissedUpdate);
  const [downloading, setDownloading] = useState(false);
  const downloads = useUpdateDownloads(running?.platform ?? null);
  const offer = updateOffer(running, release.data);
  if (!running || !offer || dismissed === offer.latest) return null;

  const title = t("desktopUpdate.title", { version: offer.latest });
  if (collapsed) {
    return (
      <Link
        to={`/settings/general#${desktopVersionSectionId}`}
        className="ni desktop-update-rail"
        aria-label={title}
        title={title}
      >
        <span className="desktop-update-rail-icon" aria-hidden="true">
          <DownloadSimpleIcon size={16} />
          <span className="desktop-update-dot" />
        </span>
        <span className="side-label">{title}</span>
      </Link>
    );
  }

  const dismiss = () => {
    dismissUpdate(offer.latest);
    setDismissed(offer.latest);
  };

  return (
    <div className="desktop-update" role="status" data-el="update-notice">
      <div className="desktop-update-head">
        <span className="desktop-update-icon" aria-hidden="true">
          {downloading ? <CheckCircleIcon size={14} /> : <DownloadSimpleIcon size={14} />}
        </span>
        <span className="desktop-update-title">
          {downloading ? t("desktopUpdate.downloadingTitle", { version: offer.latest }) : title}
        </span>
        <button
          type="button"
          className="ib desktop-update-dismiss"
          aria-label={t("desktopUpdate.dismiss")}
          onClick={dismiss}
        >
          <XIcon size={13} />
        </button>
      </div>
      <p className="desktop-update-text">
        {downloading ? <DownloadingText running={running} /> : t("desktopUpdate.body", { version: offer.running })}
      </p>
      <UpdateDownloadLinks
        downloads={downloads}
        label={downloading ? t("desktopUpdate.downloadAgain") : t("desktopUpdate.download")}
        primary={!downloading}
        onDownload={() => setDownloading(true)}
      />
    </div>
  );
}
