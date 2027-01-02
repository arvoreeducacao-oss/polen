import { ArrowLeftIcon } from "@phosphor-icons/react";
import { BrowserIcon, LaptopIcon } from "../../components/icons.tsx";
import { NavLink, Outlet, type RouteObject } from "react-router";
import { thisComputerBrowserPage, thisComputerSettingsPath } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { lazyNamed, pageWithoutSkeleton as page } from "../../lib/lazy-page.tsx";
import { windowOpenHref } from "./unreachable-screen.tsx";
import "../personalize/personalize.css";
import "./this-mac.css";

const ThisMacScreen = lazyNamed(() => import("./this-mac-screen.tsx"), "ThisMacScreen");
const UserBrowserScreen = lazyNamed(() => import("../user-browser/user-browser-screen.tsx"), "UserBrowserScreen");

export const thisComputerRoutes: RouteObject[] = [
  { index: true, element: page(<ThisMacScreen />) },
  { path: thisComputerBrowserPage, element: page(<UserBrowserScreen />) },
];

function goBack() {
  if (window.history.length > 1) window.history.back();
  else window.location.assign(windowOpenHref(window.location.search));
}

export function ThisComputerLayout() {
  const { t } = useI18n();
  const itemClass = ({ isActive }: { isActive: boolean }) => `ni${isActive ? " on" : ""}`;
  const search = window.location.search;
  return (
    <div className="app this-computer">
      <main className="main settings">
        <nav className="settings-nav" aria-label={t("executor.thisMac.title")}>
          <button type="button" className="ni" onClick={goBack}>
            <ArrowLeftIcon size={16} />
            {t("common.back")}
          </button>
          <div className="sh">{t("settings.title")}</div>
          <NavLink to={{ pathname: thisComputerSettingsPath, search }} end replace className={itemClass}>
            <LaptopIcon size={16} />
            {t("executor.thisMac.title")}
          </NavLink>
          <NavLink
            to={{ pathname: `${thisComputerSettingsPath}/${thisComputerBrowserPage}`, search }}
            replace
            className={itemClass}
          >
            <BrowserIcon size={16} />
            {t("code.userBrowser.title")}
          </NavLink>
        </nav>
        <div className="settings-body">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
