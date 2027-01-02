import { XIcon } from "@phosphor-icons/react";
import {
  AppWindowIcon,
  AppsIcon,
  BrowserIcon,
  DownloadSimpleIcon,
  InfoIcon,
  PlugIcon,
} from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import {
  appGlyphs,
  hostCanGive,
  isInstallableArtifactKind,
  type AppConnectorInfo,
  type AppHostSupport,
  type AppIcon,
  type AppManifest,
  type ArtifactSummary,
} from "@polen/shared";
import { useDismiss, usePresence } from "../../components/presence.ts";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { desktopPlatform } from "../../lib/keyboard.ts";
import { appKeys, appLink, appsApi, useAppManifest, useInstalledApps } from "./api.ts";
import {
  AppTile,
  appColors,
  defaultAppIcon,
  GlyphIcon,
  PermissionIcon,
  permissionHelp,
  permissionLabel,
  unavailableText,
  whereAppsLive,
} from "./app-parts.tsx";
import "./apps.css";

const maxNameLength = 60;

function IconPicker({ icon, onChange }: { icon: AppIcon; onChange: (icon: AppIcon) => void }) {
  const { t } = useI18n();
  const symbolId = useId();
  const colorId = useId();
  return (
    <div className="app-icon-picker" data-el="icon-picker">
      <div>
        <div className="app-icon-picker-label" id={symbolId}>
          {t("apps.install.symbol")}
        </div>
        <div className="app-icon-choices" role="group" aria-labelledby={symbolId}>
          {appGlyphs.map((glyph) => (
            <button
              key={glyph}
              type="button"
              className="app-icon-choice"
              aria-pressed={icon.glyph === glyph}
              aria-label={t(`apps.glyph.${glyph}`)}
              title={t(`apps.glyph.${glyph}`)}
              onClick={() => onChange({ ...icon, glyph })}
            >
              <GlyphIcon glyph={glyph} size={17} />
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="app-icon-picker-label" id={colorId}>
          {t("apps.install.color")}
        </div>
        <div className="app-icon-choices" role="group" aria-labelledby={colorId}>
          {appColors.map((color) => (
            <button
              key={color.name}
              type="button"
              className="app-color-choice"
              style={{ backgroundColor: color.hex }}
              aria-pressed={icon.color === color.hex}
              aria-label={t(`apps.color.${color.name}`)}
              title={t(`apps.color.${color.name}`)}
              onClick={() => onChange({ ...icon, color: color.hex })}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

type ConnectorGroup = { connectorId: string; name: string; tools: AppConnectorInfo[] };

function connectorGroups(connectors: AppConnectorInfo[]): ConnectorGroup[] {
  const groups = new Map<string, ConnectorGroup>();
  for (const info of connectors) {
    const group = groups.get(info.connectorId) ?? {
      connectorId: info.connectorId,
      name: info.connectorName ?? info.connectorId,
      tools: [],
    };
    group.tools.push(info);
    groups.set(info.connectorId, group);
  }
  return [...groups.values()];
}

function ConnectorRow({ group }: { group: ConnectorGroup }) {
  const { t } = useI18n();
  const unavailable = group.tools.some((tool) => tool.access === "unavailable");
  const writes = group.tools.some((tool) => tool.access === "write");
  const title = unavailable
    ? t("apps.install.usesUnavailable", { connector: group.name })
    : writes
      ? t("apps.install.usesWrite", { connector: group.name })
      : t("apps.install.usesRead", { connector: group.name });
  return (
    <div className={`app-perm${unavailable ? " off" : ""}`}>
      <span className="app-perm-icon" aria-hidden="true">
        <PlugIcon size={16} />
      </span>
      <div className="app-perm-text">
        <div className="app-perm-title">{title}</div>
        <div className="app-perm-sub">{group.tools.map((tool) => tool.label ?? tool.tool).join(", ")}</div>
      </div>
    </div>
  );
}

function ManifestSections({ manifest, host }: { manifest: AppManifest; host: AppHostSupport | null }) {
  const { t } = useI18n();
  const connectors = connectorGroups(manifest.connectors);
  return (
    <>
      <div className="app-install-section">{t("apps.install.freeTitle")}</div>
      <div className="app-perm" data-el="default-powers">
        <span className="app-perm-icon" aria-hidden="true">
          <BrowserIcon size={16} />
        </span>
        <div className="app-perm-text">
          <div className="app-perm-title">{t("apps.install.free")}</div>
          <div className="app-perm-sub">{t("apps.install.freeHelp")}</div>
        </div>
      </div>

      <div className="app-install-section">{t("apps.install.asksTitle")}</div>
      <div data-el="asks">
        {manifest.asks.length === 0 ? (
          <p className="sub2">{t("apps.install.asksNone")}</p>
        ) : (
          manifest.asks.map((permission) => {
            const unavailable = permission !== "notifications" && !hostCanGive(host, permission);
            return (
              <div key={permission} className={`app-perm${unavailable ? " off" : ""}`}>
                <span className="app-perm-icon" aria-hidden="true">
                  <PermissionIcon permission={permission} />
                </span>
                <div className="app-perm-text">
                  <div className="app-perm-title">{permissionLabel(permission, null, t)}</div>
                  <div className="app-perm-sub">
                    {unavailable ? unavailableText(permission, t) : permissionHelp(permission, t)}
                  </div>
                </div>
                <span className="app-perm-when">
                  {unavailable ? t("apps.install.notHere") : t("apps.install.firstTime")}
                </span>
              </div>
            );
          })
        )}
      </div>

      {connectors.length > 0 ? (
        <>
          <div className="app-install-section">{t("apps.install.usesTitle")}</div>
          <div data-el="uses-polen">
            {connectors.map((group) => (
              <ConnectorRow key={group.connectorId} group={group} />
            ))}
            <p className="app-install-uses-help">{t("apps.install.usesHelp")}</p>
          </div>
        </>
      ) : null}
    </>
  );
}

function ManifestSkeleton() {
  const { t } = useI18n();
  return (
    <div className="skeleton-stack" role="status" style={{ marginTop: 16 }}>
      <span className="sr-only">{t("common.loading")}</span>
      {["34%", "88%", "40%", "76%", "70%"].map((width, index) => (
        <span key={index} className="skeleton" style={{ width }} aria-hidden="true" />
      ))}
    </div>
  );
}

export function InstallAppDialog({
  artifact,
  host,
  open,
  onClose,
}: {
  artifact: ArtifactSummary;
  host: AppHostSupport | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const presence = usePresence(open);
  const panel = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const manifest = useAppManifest(artifact.id, open);
  const [name, setName] = useState(artifact.title.slice(0, maxNameLength));
  const [icon, setIcon] = useState<AppIcon>(defaultAppIcon);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useDismiss(open && !busy, panel, onClose);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    nameInput.current?.focus();
    return () => opener?.focus();
  }, [open]);

  const trimmed = name.trim();

  const install = async () => {
    if (!trimmed || !manifest.data || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const app = await appsApi.install({ artifactId: artifact.id, name: trimmed, icon });
      await client.invalidateQueries({ queryKey: appKeys.list });
      onClose();
      window.location.assign(appLink(app.id));
    } catch (error) {
      if (error instanceof ApiError && error.code === "already_installed") {
        await client.invalidateQueries({ queryKey: appKeys.list });
        onClose();
        return;
      }
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  if (!presence.mounted) return null;
  return (
    <div className="dialog-scrim" data-state={presence.state}>
      <div
        ref={panel}
        className="dialog app-install"
        data-state={presence.state}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-el="install-dialog"
      >
        <div className="row app-install-head">
          <h2 className="h2" id={titleId}>
            {t("apps.install.title", { title: artifact.title })}
          </h2>
          <button type="button" className="ib" aria-label={t("common.close")} onClick={onClose}>
            <XIcon size={16} />
          </button>
        </div>

        <div className="app-install-identity" data-el="app-identity">
          <AppTile icon={icon} size={52} />
          <label className="app-install-name">
            <span className="lbl">{t("apps.install.name")}</span>
            <span className="field">
              <input
                ref={nameInput}
                value={name}
                maxLength={maxNameLength}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void install();
                }}
              />
            </span>
          </label>
          <button
            type="button"
            className="btn g sm"
            aria-expanded={picking}
            onClick={() => setPicking((current) => !current)}
            data-el="change-icon"
          >
            {picking ? t("apps.install.iconDone") : t("apps.install.changeIcon")}
          </button>
        </div>
        {picking ? <IconPicker icon={icon} onChange={setIcon} /> : null}
        <div className="app-install-where" data-el="where-it-shows">
          <AppsIcon size={15} className="accent" aria-hidden="true" />
          <span>{whereAppsLive(t).install}</span>
        </div>

        {manifest.isLoading ? (
          <ManifestSkeleton />
        ) : manifest.error || !manifest.data ? (
          <div className="app-install-note" role="alert">
            <InfoIcon size={15} aria-hidden="true" />
            <div className="app-install-note-text">{t("apps.install.readFailed")}</div>
            <button type="button" className="btn sm" onClick={() => void manifest.refetch()}>
              {t("common.retry")}
            </button>
          </div>
        ) : (
          <ManifestSections manifest={manifest.data} host={host} />
        )}

        <div className="app-install-note" data-el="needs-polen">
          <InfoIcon size={15} className="accent" aria-hidden="true" />
          <div className="app-install-note-text">{t("apps.install.needs")}</div>
        </div>

        {failed ? (
          <p className="help err" role="alert">
            {t("apps.install.failed")}
          </p>
        ) : null}
        <div className="dialog-actions">
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="btn p"
            disabled={!trimmed || !manifest.data || busy}
            onClick={() => void install()}
            data-el="confirm-install"
          >
            <DownloadSimpleIcon size={15} />
            {busy ? t("apps.install.installing") : t("apps.install.submit")}
          </button>
        </div>
      </div>
    </div>
  );
}

function useDesktopApps(artifact: ArtifactSummary) {
  const desktop = desktopPlatform() !== null && isInstallableArtifactKind(artifact.kind);
  const apps = useInstalledApps(desktop);
  const installed = apps.data?.apps.find((app) => app.artifactId === artifact.id) ?? null;
  return { ready: desktop && apps.data !== undefined, installed, host: apps.data?.host ?? null };
}

export function InstallAppButton({ artifact }: { artifact: ArtifactSummary }) {
  const { t } = useI18n();
  const { ready, installed, host } = useDesktopApps(artifact);
  const [dialog, setDialog] = useState({ open: false, session: 0 });
  if (!ready) return null;

  if (installed) {
    return (
      <a className="btn sm" href={appLink(installed.id)} title={t("apps.install.openApp")} data-el="open-app">
        <AppWindowIcon size={15} />
        <span className="top-label">{t("apps.install.openApp")}</span>
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        className="btn p sm"
        title={t("apps.install.button")}
        onClick={() => setDialog((current) => ({ open: true, session: current.session + 1 }))}
        data-el="install-app"
      >
        <AppWindowIcon size={15} />
        <span className="top-label">{t("apps.install.button")}</span>
      </button>
      {dialog.session > 0 ? (
        <InstallAppDialog
          key={dialog.session}
          artifact={artifact}
          host={host}
          open={dialog.open}
          onClose={() => setDialog((current) => ({ ...current, open: false }))}
        />
      ) : null}
    </>
  );
}

export function InstalledDetail({ artifact }: { artifact: ArtifactSummary }) {
  const { t } = useI18n();
  const { ready, installed } = useDesktopApps(artifact);
  if (!ready) return null;
  return (
    <div className="file-detail">
      <span className="file-detail-label">{t("apps.install.detail")}</span>
      <span className="file-detail-value">
        {installed ? t("apps.install.installedVersion", { version: installed.version }) : t("apps.install.notYet")}
      </span>
    </div>
  );
}
