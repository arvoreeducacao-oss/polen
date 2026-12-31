import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { thisComputerSettingsPath } from "@polen/shared";
import { HelpTip } from "../../components/help-tip.tsx";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { desktopPlatform } from "../../lib/keyboard.ts";
import { keys } from "../../lib/queries.ts";
import { usePhoneScreens } from "../../phone/phone-screens.ts";
import { PhoneSettingsPage } from "../../phone/settings/settings-page.tsx";
import { CompanyNavGroup } from "../company/company-nav.tsx";
import { customizeLinks, settingsLinksFor, type SettingsLink } from "./settings-links.tsx";
import "./personalize.css";

function NavGroup({ title, links }: { title: string; links: SettingsLink[] }) {
  const { t } = useI18n();
  return (
    <>
      <div className="sh">{title}</div>
      {links.map((link) =>
        link.opensThisComputer ? (
          <a key={link.to} href={link.to} className="ni">
            <link.icon size={16} />
            <span className="settings-nav-label">{t(link.label)}</span>
          </a>
        ) : (
          <NavLink key={link.to} to={link.to} className={({ isActive }) => `ni${isActive ? " on" : ""}`}>
            <link.icon size={16} />
            <span className="settings-nav-label">{t(link.label)}</span>
          </NavLink>
        ),
      )}
    </>
  );
}

function SettingsFrame() {
  const { t } = useI18n();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const links = settingsLinksFor(me.data?.mode, desktopPlatform() !== null);
  return (
    <main className="main settings">
      <nav className="settings-nav" aria-label={t("settings.title")}>
        <NavGroup title={t("prefs.customize")} links={customizeLinks} />
        <NavGroup title={t("settings.title")} links={links} />
        <CompanyNavGroup />
      </nav>
      <div className="settings-body">
        <Outlet />
      </div>
    </main>
  );
}

export function SettingsLayout() {
  return usePhoneScreens() ? <Outlet /> : <SettingsFrame />;
}

export type SettingsWidth = "column" | "wide";

export function SettingsPage({
  title,
  help,
  width = "column",
  actions,
  children,
}: {
  title: string;
  help?: ReactNode;
  width?: SettingsWidth;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const ofThisComputer = useLocation().pathname.startsWith(thisComputerSettingsPath);
  const phone = usePhoneScreens();
  if (phone && !ofThisComputer)
    return (
      <PhoneSettingsPage title={title} help={help} actions={actions}>
        {children}
      </PhoneSettingsPage>
    );
  return (
    <div className="settings-scroll">
      <div className={`settings-column${width === "wide" ? " wide" : ""}`}>
        <div className="top settings-head">
          <h1 className="t settings-title">{title}</h1>
          {help ? <HelpTip label={t("common.helpAbout", { topic: title })}>{help}</HelpTip> : null}
          <span className="sp" />
          {actions}
        </div>
        {children}
      </div>
    </div>
  );
}
