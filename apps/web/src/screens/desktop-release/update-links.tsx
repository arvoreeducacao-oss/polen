import { DownloadSimpleIcon } from "../../components/icons.tsx";
import type { DesktopInstallerKind } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import type { UpdateDownload } from "./release.ts";

export const installerLabel: Record<DesktopInstallerKind, MessageKey> = {
  dmg: "desktopDownload.button.mac",
  exe: "desktopDownload.button.windows",
  appimage: "desktopDownload.button.appimage",
  deb: "desktopDownload.button.deb",
};

export function UpdateDownloadLinks({
  downloads,
  label,
  primary,
  onDownload,
}: {
  downloads: UpdateDownload[];
  label: string;
  primary: boolean;
  onDownload?: () => void;
}) {
  const { t } = useI18n();
  if (downloads.length === 0) return null;
  const several = downloads.length > 1;
  return (
    <div className="desktop-update-actions">
      {downloads.map((download, index) => (
        <a
          key={download.href}
          className={primary && index === 0 ? "btn sm p" : "btn sm"}
          href={download.href}
          {...(download.inBrowser ? { target: "_blank" } : {})}
          rel="noreferrer"
          onClick={onDownload}
        >
          <DownloadSimpleIcon size={14} aria-hidden="true" />
          {several && download.kind ? t(installerLabel[download.kind]) : label}
        </a>
      ))}
    </div>
  );
}
