import { CircleNotchIcon } from "@phosphor-icons/react";
import { ArrowClockwiseIcon, SparkleIcon, WarningCircleIcon } from "./icons.tsx";
import { useEffect, useRef, useState } from "react";
import { useLocation, useRouteError } from "react-router";
import { thisComputerSettingsPath } from "@polen/shared";
import { useI18n } from "../lib/i18n.tsx";
import { browserReloadPlace, errorDetail, isStaleBuildError, reloadOnceForNewBuild } from "../lib/stale-build.ts";
import { windowOpenHref } from "../screens/this-mac/unreachable-screen.tsx";

export function homeAfterError(location: { pathname: string; search: string }): string {
  const thisComputer =
    location.pathname === thisComputerSettingsPath || location.pathname.startsWith(`${thisComputerSettingsPath}/`);
  return thisComputer ? windowOpenHref(location.search) : "/";
}

export function RouteErrorView({
  error,
  reloading = false,
  home = "/",
  onReload,
}: {
  error: unknown;
  reloading?: boolean;
  home?: string;
  onReload: () => void;
}) {
  const { t } = useI18n();
  const stale = isStaleBuildError(error);
  if (reloading) {
    return (
      <main className="main route-error">
        <div className="center-state" role="status">
          <div className="box">
            <CircleNotchIcon size={22} className="spin muted" />
            <p className="sub2">{t("appError.updating")}</p>
          </div>
        </div>
      </main>
    );
  }
  return (
    <main className="main route-error">
      <div className="center-state" role="alert">
        <div className="box empty-box">
          <span className="empty-icon" aria-hidden="true">
            {stale ? <SparkleIcon size={24} /> : <WarningCircleIcon size={24} />}
          </span>
          <div className="empty-title">{stale ? t("appError.updatedTitle") : t("appError.title")}</div>
          <p className="sub2">{stale ? t("appError.updatedText") : t("appError.text")}</p>
          <div className="row route-error-actions">
            <button type="button" className="btn p sm" onClick={onReload}>
              <ArrowClockwiseIcon size={14} />
              {t("appError.reload")}
            </button>
            {stale ? null : (
              <a className="btn sm" href={home}>
                {t("appError.home")}
              </a>
            )}
          </div>
          <details className="route-error-details">
            <summary>{t("appError.details")}</summary>
            <pre className="mono">{errorDetail(error)}</pre>
          </details>
        </div>
      </div>
    </main>
  );
}

export function RouteError() {
  const error = useRouteError();
  const location = useLocation();
  const stale = isStaleBuildError(error);
  const [reloading, setReloading] = useState(stale);
  const tried = useRef(false);

  useEffect(() => {
    if (!stale || tried.current) return;
    tried.current = true;
    const target = new URL(`${location.pathname}${location.search}${location.hash}`, window.location.origin).href;
    if (!reloadOnceForNewBuild(browserReloadPlace(target))) setReloading(false);
  }, [stale, location.pathname, location.search, location.hash]);

  return (
    <RouteErrorView
      error={error}
      reloading={reloading}
      home={homeAfterError(location)}
      onReload={() => window.location.reload()}
    />
  );
}
