import { CompanyPersonAvatar } from "../../components/company-person-avatar.tsx";
import { useComputerStatus } from "../../lib/computer-update.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { usePreferences } from "../../lib/queries.ts";
import { useCompanyMe } from "../../screens/company/queries.ts";
import "../agent/agent.css";

export function PersonHead() {
  const { t } = useI18n();
  const company = useCompanyMe().data;
  const preferences = usePreferences().data;
  const computer = useComputerStatus();
  const name = company?.person.name || preferences?.name || t("app.name");
  return (
    <div className="ph-settings-person">
      <CompanyPersonAvatar orgId={company?.person.id ?? null} name={name} className="ph-av ph-av-big" />
      <div className="ph-grow">
        <p className="ph-item-title ph-cut">{name}</p>
        <p className="ph-item-line ph-strip-line">
          <span className={computer === "ready" ? "ph-dot on" : "ph-dot need"} aria-hidden="true" />
          {t(computer === "ready" ? "phoneScreens.account.computerOn" : `computer.${computer}.title`)}
        </p>
      </div>
    </div>
  );
}
