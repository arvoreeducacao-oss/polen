import type { MyCompany } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { companyAdminLinks, companyDriveHeading, companyRequestsPage } from "../../screens/company/company-nav.tsx";
import { useConnectorRequests } from "../../screens/company/queries.ts";
import { PhoneRoom } from "../room.tsx";
import { GoRow } from "../rows.tsx";
import "./settings.css";

const drivePages = companyAdminLinks.filter(({ to }) => to.startsWith(`${companyDriveHeading}/`));
const pages = companyAdminLinks.filter(({ to }) => !to.startsWith(companyDriveHeading));

export function PhoneCompanyScreen({ company }: { company: MyCompany["company"] }) {
  const { t } = useI18n();
  const waiting = useConnectorRequests().data?.length ?? 0;
  return (
    <PhoneRoom parent="/settings">
      <h1 className="ph-room-name">{company.name}</h1>
      <nav aria-label={t("phoneScreens.settings.manage", { company: company.name })}>
        <div className="ph-group">
          {pages.map(({ to, label, icon }) => (
            <GoRow
              key={to}
              icon={icon ?? undefined}
              label={t(label)}
              value={
                to === companyRequestsPage && waiting > 0
                  ? t("phoneScreens.settings.waiting", { count: waiting })
                  : null
              }
              to={to}
            />
          ))}
        </div>
        <div className="ph-section">
          <h2>{t("company.nav.drive")}</h2>
        </div>
        <div className="ph-group">
          {drivePages.map(({ to, label }) => (
            <GoRow key={to} label={t(label)} to={to} />
          ))}
        </div>
      </nav>
    </PhoneRoom>
  );
}
