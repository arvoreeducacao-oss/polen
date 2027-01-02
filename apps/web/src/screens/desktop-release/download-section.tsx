import { AppleLogoIcon, LinuxLogoIcon, WindowsLogoIcon } from "@phosphor-icons/react";
import { ArrowSquareOutIcon, DownloadSimpleIcon } from "../../components/icons.tsx";
import { useId, useState, type ReactNode } from "react";
import { DesktopPlatform, desktopGatewayDownloadPath, desktopReleasesPage, type DesktopInstaller } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { browserDesktopPlatform, installersFor, useLatestDesktopRelease } from "./release.ts";
import { RichText } from "./rich-text.tsx";
import { installerLabel } from "./update-links.tsx";
import "./desktop-release.css";

const systemIcon: Record<DesktopPlatform, ReactNode> = {
  mac: <AppleLogoIcon size={15} aria-hidden="true" />,
  windows: <WindowsLogoIcon size={15} aria-hidden="true" />,
  linux: <LinuxLogoIcon size={15} aria-hidden="true" />,
};

function Steps({ platform }: { platform: DesktopPlatform }) {
  const { t } = useI18n();
  const strong = (key: MessageKey) => <strong>{t(key)}</strong>;
  const firstSteps: ReactNode[] =
    platform === "mac"
      ? [t("desktopDownload.step.macOpen")]
      : platform === "windows"
        ? [
            t("desktopDownload.step.windowsOpen"),
            <RichText
              key="first-run"
              template={t("desktopDownload.step.windowsFirstRun")}
              parts={{ strong: strong("desktopDownload.step.windowsFirstRunStrong") }}
            />,
          ]
        : [
            <RichText
              key="open"
              template={t("desktopDownload.step.linuxOpen")}
              parts={{ strong: strong("desktopDownload.step.linuxOpenStrong") }}
            />,
          ];
  const signIn = (
    <RichText
      template={t("desktopDownload.step.signIn")}
      parts={{
        strong: strong("welcome.companyTitle"),
        address: <code className="desktop-download-address">{window.location.host}</code>,
      }}
    />
  );
  return (
    <ol className="desktop-download-steps">
      {[...firstSteps, signIn].map((step, index) => (
        <li key={index}>
          <span className="desktop-download-step-number" aria-hidden="true">
            {index + 1}
          </span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  );
}

function DownloadLink({ installer, primary }: { installer: DesktopInstaller; primary: boolean }) {
  const { t } = useI18n();
  return (
    <a className={primary ? "btn p" : "btn"} href={desktopGatewayDownloadPath(installer.file)} rel="noreferrer">
      <DownloadSimpleIcon size={16} aria-hidden="true" />
      {t(installerLabel[installer.kind])}
    </a>
  );
}

export function DesktopDownloadSection() {
  const { t } = useI18n();
  const titleId = useId();
  const detected = browserDesktopPlatform();
  const [platform, setPlatform] = useState<DesktopPlatform | null>(detected);
  const release = useLatestDesktopRelease(detected !== null);
  if (!detected || !platform) return null;

  const [primary, ...secondary] = installersFor(platform);
  const version = release.data?.version;
  const details = [version ? t("desktopDownload.version", { version }) : null, t(`desktopDownload.needs.${platform}`)]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="relay-section desktop-download" aria-labelledby={titleId} data-el="desktop-download">
      <h2 className="h2" id={titleId}>
        {t("desktopDownload.title")}
      </h2>
      <p className="sub2">{t("desktopDownload.help")}</p>
      <div className="card desktop-download-card">
        <div className="desktop-download-head">
          <span className="desktop-download-tile">
            <RastroSeal size={48} radius={14} />
          </span>
          <div className="desktop-download-heading">
            <div className="desktop-download-name">
              {systemIcon[platform]}
              {t(`desktopDownload.for.${platform}`)}
            </div>
            <div className="desktop-download-details">{details}</div>
          </div>
          <div className="desktop-download-actions">
            {secondary.map((installer) => (
              <DownloadLink key={installer.file} installer={installer} primary={false} />
            ))}
            {primary ? <DownloadLink installer={primary} primary /> : null}
          </div>
        </div>
        <Steps platform={platform} />
        <div className="desktop-download-other">
          <span>{t("desktopDownload.otherSystem")}</span>
          {DesktopPlatform.options
            .filter((other) => other !== platform)
            .map((other) => (
              <button key={other} type="button" className="btn sm" onClick={() => setPlatform(other)}>
                {systemIcon[other]}
                {t(`desktopDownload.system.${other}`)}
              </button>
            ))}
          <a className="desktop-download-all" href={desktopReleasesPage} target="_blank" rel="noreferrer">
            {t("desktopDownload.allVersions")}
            <ArrowSquareOutIcon size={13} aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
