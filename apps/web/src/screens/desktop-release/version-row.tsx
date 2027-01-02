import { DownloadSimpleIcon } from "../../components/icons.tsx";
import { useEffect } from "react";
import { useLocation } from "react-router";
import { SettingRow } from "../../components/setting-row.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import {
  desktopVersionSectionId,
  runningDesktop,
  updateOffer,
  useLatestDesktopRelease,
  useUpdateDownloads,
} from "./release.ts";
import { UpdateDownloadLinks } from "./update-links.tsx";
import "./desktop-release.css";

export function DesktopVersionRow() {
  const { t } = useI18n();
  const location = useLocation();
  const running = runningDesktop();
  const release = useLatestDesktopRelease(running !== null);
  const downloads = useUpdateDownloads(running?.platform ?? null);
  useEffect(() => {
    if (location.hash === `#${desktopVersionSectionId}`) {
      document.getElementById(desktopVersionSectionId)?.scrollIntoView({ block: "center" });
    }
  }, [location.hash]);
  if (!running) return null;

  const offer = updateOffer(running, release.data);
  const version = running.version;
  const hint = offer
    ? t("desktopUpdate.versionBehind", { version })
    : release.isError
      ? t("desktopUpdate.versionFailed", { version })
      : release.data
        ? t("desktopUpdate.versionCurrent", { version })
        : t("desktopUpdate.versionUnknown", { version });

  return (
    <SettingRow
      id={desktopVersionSectionId}
      label={t("desktopUpdate.versionLabel")}
      hint={hint}
      badge={
        offer ? (
          <span className="desktop-version-badge">
            <DownloadSimpleIcon size={12} aria-hidden="true" />
            {t("desktopUpdate.versionAvailable", { version: offer.latest })}
          </span>
        ) : null
      }
      control={
        offer ? (
          <UpdateDownloadLinks
            downloads={downloads}
            label={t("desktopUpdate.versionDownload", { version: offer.latest })}
            primary
          />
        ) : null
      }
    />
  );
}
