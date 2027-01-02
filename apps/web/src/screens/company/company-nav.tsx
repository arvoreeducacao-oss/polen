import { SlackLogoIcon, type Icon } from "@phosphor-icons/react";
import {
  BuildingsIcon,
  ChartBarIcon,
  DevicesIcon,
  HardDrivesIcon,
  KeyIcon,
  ListMagnifyingGlassIcon,
  PuzzlePieceIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  UsersThreeIcon,
} from "../../components/icons.tsx";
import { NavLink } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { useCompanyMe, useConnectorRequests } from "./queries.ts";
import "./company.css";

export type CompanyLink = { to: string; label: MessageKey; icon: Icon | null };

export const companyDriveHeading = "/settings/company/drive";
export const companyRequestsPage = "/settings/company/connectors";

export const companyAdminLinks: CompanyLink[] = [
  { to: "/settings/company/people", label: "company.nav.people", icon: UsersThreeIcon },
  { to: "/settings/company/connections", label: "company.nav.connections", icon: KeyIcon },
  { to: "/settings/company/models", label: "company.nav.models", icon: SlidersHorizontalIcon },
  { to: "/settings/company/usage", label: "company.nav.usage", icon: ChartBarIcon },
  { to: "/settings/company/audit", label: "company.nav.audit", icon: ListMagnifyingGlassIcon },
  { to: companyRequestsPage, label: "company.nav.allowed", icon: PuzzlePieceIcon },
  { to: companyDriveHeading, label: "company.nav.drive", icon: HardDrivesIcon },
  { to: "/settings/company/drive/sharing", label: "company.nav.driveSharing", icon: null },
  { to: "/settings/company/drive/retention", label: "company.nav.driveRetention", icon: null },
  { to: "/settings/company/drive/holds", label: "company.nav.driveHolds", icon: null },
  { to: "/settings/company/slack", label: "company.nav.slack", icon: SlackLogoIcon },
  { to: "/settings/company/devices", label: "company.nav.devices", icon: DevicesIcon },
  { to: "/settings/company/policies", label: "company.nav.policies", icon: ShieldCheckIcon },
];

export function CompanyNavGroup() {
  const { t } = useI18n();
  const me = useCompanyMe();
  const requests = useConnectorRequests(me.data?.person.role === "admin");
  const waiting = requests.data?.length ?? 0;
  if (!me.data) return null;
  const company = me.data.company.name;
  if (me.data.person.role !== "admin")
    return (
      <>
        <div className="sh co-nav-title">{company}</div>
        <NavLink to="/settings/company" end className={({ isActive }) => `ni${isActive ? " on" : ""}`}>
          <BuildingsIcon size={16} />
          <span className="settings-nav-label">{t("company.nav.overview", { company })}</span>
        </NavLink>
      </>
    );
  return (
    <>
      <div className="sh co-nav-title">
        {company}
        <span className="tag">{t("company.admin")}</span>
      </div>
      {companyAdminLinks.map((link) =>
        link.to === companyDriveHeading ? (
          <div key={link.to} className="ni co-nav-heading">
            {link.icon ? <link.icon size={16} /> : null}
            <span className="settings-nav-label">{t(link.label)}</span>
          </div>
        ) : (
          <NavLink
            key={link.to}
            to={link.to}
            className={({ isActive }) => `ni${link.icon ? "" : " co-subnav"}${isActive ? " on" : ""}`}
          >
            {link.icon ? <link.icon size={16} /> : null}
            <span className="settings-nav-label">{t(link.label)}</span>
            {link.to === companyRequestsPage && waiting > 0 ? (
              <span className="co-nav-count" aria-label={t("company.allowed.requestsWaiting", { count: waiting })}>
                {waiting}
              </span>
            ) : null}
          </NavLink>
        ),
      )}
    </>
  );
}
