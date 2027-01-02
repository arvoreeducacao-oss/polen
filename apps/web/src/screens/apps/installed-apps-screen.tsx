import { CaretDownIcon } from "@phosphor-icons/react";
import { AppWindowIcon, FolderIcon, PlugIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import type {
  AppConnectorAccess,
  AppConnectorInfo,
  AppConnectorRule,
  AppGrantState,
  AppHostSupport,
  AppPermission,
  InstalledApp,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { desktopPlatform } from "../../lib/keyboard.ts";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import {
  appKeys,
  appLink,
  appsApi,
  forgetApp,
  rememberApp,
  useAppsChanged,
  useAppManifest,
  useConnectorRules,
  useInstalledApps,
} from "./api.ts";
import { AppTile, PermissionIcon, permissionLabel, unavailableText, whereAppsLive } from "./app-parts.tsx";
import { grantState } from "./bridge.ts";
import "./apps.css";

function shortDate(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(iso));
}

function PermissionRow({
  app,
  host,
  permission,
  busy,
  onDecide,
}: {
  app: InstalledApp;
  host: AppHostSupport | null;
  permission: AppPermission;
  busy: boolean;
  onDecide: (permission: AppPermission, state: AppGrantState) => void;
}) {
  const { t } = useI18n();
  const state = grantState(app, permission, host);
  if (state === "unavailable" && permission !== "notifications") {
    return (
      <div className="app-perm-row off" data-el={`permission-${permission}`}>
        <PermissionIcon permission={permission} size={15} />
        <div className="app-perm-label">
          {permissionLabel(permission, app, t)}
          <span>{unavailableText(permission, t)}</span>
        </div>
        <span className="app-pill">{t("apps.settings.notHere")}</span>
      </div>
    );
  }
  const pill =
    state === "allowed"
      ? { className: "ok", label: t("apps.settings.allowed") }
      : state === "denied"
        ? { className: "", label: t("apps.settings.denied") }
        : { className: "wait", label: t("apps.settings.waiting") };
  return (
    <div className="app-perm-row" data-el={`permission-${permission}`}>
      <PermissionIcon permission={permission} size={15} />
      <div className="app-perm-label">
        {permissionLabel(permission, app, t)}
        {state === "pending" ? <span>{t("apps.settings.askedBy", { version: app.version })}</span> : null}
      </div>
      <span className={`app-pill ${pill.className}`}>{pill.label}</span>
      {state === "allowed" ? (
        <button type="button" className="btn g sm" disabled={busy} onClick={() => onDecide(permission, "denied")}>
          {t("apps.settings.turnOff")}
        </button>
      ) : (
        <button type="button" className="btn sm" disabled={busy} onClick={() => onDecide(permission, "allowed")}>
          {t("apps.settings.allow")}
        </button>
      )}
    </div>
  );
}

function ConnectorRules({ app }: { app: InstalledApp }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const rules = useConnectorRules(app.id);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!rules.data || rules.data.length === 0) return null;

  const revoke = async (rule: AppConnectorRule) => {
    setBusy(true);
    setFailed(false);
    try {
      await appsApi.removeConnectorRule(app.id, rule);
      client.setQueryData<AppConnectorRule[]>(appKeys.rules(app.id), (current) =>
        current?.filter((item) => item.connectorId !== rule.connectorId || item.tool !== rule.tool),
      );
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="app-perms-group">{t("apps.settings.always")}</div>
      {rules.data.map((rule) => (
        <div key={`${rule.connectorId}:${rule.tool}`} className="app-perm-row" data-el="always-rule">
          <PlugIcon size={15} aria-hidden="true" />
          <div className="app-perm-label">
            {rule.connectorName ?? rule.connectorId} · {rule.label ?? rule.tool}
            <span>{t("apps.settings.alwaysSince", { date: shortDate(rule.decidedAt, locale) })}</span>
          </div>
          <span className="app-pill ok">{t("apps.settings.alwaysPill")}</span>
          <button type="button" className="btn g sm" disabled={busy} onClick={() => void revoke(rule)}>
            {t("apps.settings.turnOff")}
          </button>
        </div>
      ))}
      {failed ? (
        <p className="help err" role="alert">
          {t("apps.settings.failed")}
        </p>
      ) : null}
    </>
  );
}

const accessLabel: Record<AppConnectorAccess, MessageKey> = {
  read: "apps.settings.accessRead",
  write: "apps.settings.accessWrite",
  unavailable: "apps.settings.accessUnavailable",
};

function ConnectorUses({ app }: { app: InstalledApp }) {
  const { t } = useI18n();
  const manifest = useAppManifest(app.artifactId, app.connectors.length > 0);
  if (app.connectors.length === 0) return null;
  const rows: AppConnectorInfo[] =
    manifest.data?.connectors ??
    app.connectors.map((use) => ({ ...use, connectorName: null, label: null, access: "write" as const }));
  return (
    <>
      <div className="app-perms-group">{t("apps.settings.throughBrand")}</div>
      {rows.map((row) => (
        <div
          key={`${row.connectorId}:${row.tool}`}
          className={`app-perm-row${row.access === "unavailable" ? " off" : ""}`}
          data-el="connector"
        >
          <PlugIcon size={15} aria-hidden="true" />
          <div className="app-perm-label">
            {row.connectorName ?? row.connectorId} · {row.label ?? row.tool}
          </div>
          {manifest.data ? <span className="app-pill">{t(accessLabel[row.access])}</span> : null}
        </div>
      ))}
    </>
  );
}

function AppPermissions({ app, host }: { app: InstalledApp; host: AppHostSupport | null }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const decide = async (permission: AppPermission, state: AppGrantState) => {
    setBusy(true);
    setFailed(false);
    try {
      rememberApp(client, await appsApi.decide(app.id, permission, state));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-perms" id={`${app.id}-permissions`}>
      <div className="app-perms-group">{t("apps.settings.permissions")}</div>
      {app.asks.length === 0 ? (
        <div className="app-perm-row">
          <span className="app-perm-label muted">{t("apps.settings.noPermissions")}</span>
        </div>
      ) : (
        app.asks.map((permission) => (
          <PermissionRow
            key={permission}
            app={app}
            host={host}
            permission={permission}
            busy={busy}
            onDecide={(chosen, state) => void decide(chosen, state)}
          />
        ))
      )}
      <ConnectorUses app={app} />
      <ConnectorRules app={app} />
      {failed ? (
        <p className="help err" role="alert">
          {t("apps.settings.failed")}
        </p>
      ) : null}
    </div>
  );
}

function AppCard({ app, host, startOpen }: { app: InstalledApp; host: AppHostSupport | null; startOpen: boolean }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [expanded, setExpanded] = useState(startOpen || app.pending.length > 0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const desktop = desktopPlatform() !== null;

  const uninstall = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await appsApi.uninstall(app.id);
      forgetApp(client, app.id);
      void client.invalidateQueries({ queryKey: appKeys.all });
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <div className="card app-card" data-el={`app-${app.id}`}>
      <div className="app-card-row">
        <AppTile icon={app.icon} />
        <div className="app-card-text">
          <div className="app-card-name">{app.name}</div>
          <div className="app-card-meta">
            {t("apps.settings.meta", { version: app.version, date: shortDate(app.createdAt, locale) })}
          </div>
        </div>
        <div className="app-card-actions">
          {desktop ? (
            <a className="btn sm" href={appLink(app.id)} data-el="open-app">
              {t("apps.settings.open")}
            </a>
          ) : null}
          {expanded ? (
            <>
              <Link className="btn sm" to={`/files/${app.artifactId}`} data-el="open-artifact">
                {t("apps.settings.viewArtifact")}
              </Link>
              <button
                type="button"
                className="btn g sm"
                disabled={busy}
                onClick={() => setConfirming(true)}
                data-el="uninstall"
              >
                {t("apps.settings.uninstall")}
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="ib app-card-toggle"
            aria-expanded={expanded}
            aria-controls={`${app.id}-permissions`}
            aria-label={t("apps.settings.showPermissions", { app: app.name })}
            onClick={() => setExpanded((current) => !current)}
          >
            <CaretDownIcon size={15} />
          </button>
        </div>
      </div>
      {confirming ? (
        <div className="app-confirm" role="alert">
          <span className="app-confirm-text">{t("apps.settings.uninstallConfirm", { app: app.name })}</span>
          <button type="button" className="btn g sm" disabled={busy} onClick={() => setConfirming(false)}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn danger sm" disabled={busy} onClick={() => void uninstall()}>
            {t("apps.settings.uninstallYes")}
          </button>
        </div>
      ) : null}
      {failed ? (
        <p className="help err app-card-error" role="alert">
          {t("apps.settings.failed")}
        </p>
      ) : null}
      {expanded ? <AppPermissions app={app} host={host} /> : null}
    </div>
  );
}

function ListSkeleton() {
  const { t } = useI18n();
  return (
    <div className="app-list" role="status">
      <span className="sr-only">{t("common.loading")}</span>
      {[0, 1, 2].map((index) => (
        <div key={index} className="card app-card-skeleton" aria-hidden="true">
          <span className="skeleton skeleton-tile" />
          <div className="skeleton-stack app-card-text">
            <span className="skeleton" style={{ width: "38%" }} />
            <span className="skeleton" style={{ width: "62%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function InstalledAppsList({
  apps,
  host,
  focus,
}: {
  apps: InstalledApp[];
  host: AppHostSupport | null;
  focus: string | null;
}) {
  const { t } = useI18n();
  if (apps.length === 0) {
    return (
      <EmptyState icon={<AppWindowIcon size={26} />} title={t("apps.settings.empty")}>
        <p className="sub2">{t("apps.settings.emptyHelp")}</p>
        <Link className="btn sm" to="/files">
          {t("apps.settings.goToFiles")}
        </Link>
      </EmptyState>
    );
  }
  return (
    <>
      <div className="app-list">
        {apps.map((app, index) => (
          <AppCard key={app.id} app={app} host={host} startOpen={focus ? focus === app.id : index === 0} />
        ))}
      </div>
      <p className="app-where" data-el="where-installed">
        <FolderIcon size={14} aria-hidden="true" />
        {whereAppsLive(t).settings} {t("apps.settings.uninstallNote")}
      </p>
    </>
  );
}

export function InstalledAppsScreen() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const apps = useInstalledApps();
  useAppsChanged();
  return (
    <SettingsPage title={t("apps.settings.title")}>
      <p className="sub2">{t("apps.settings.help")}</p>
      {apps.isLoading ? (
        <ListSkeleton />
      ) : apps.error || !apps.data ? (
        <ErrorState error={apps.error} onRetry={() => void apps.refetch()} />
      ) : (
        <InstalledAppsList apps={apps.data.apps} host={apps.data.host} focus={params.get("app")} />
      )}
    </SettingsPage>
  );
}
