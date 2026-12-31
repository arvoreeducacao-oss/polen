import { useI18n } from "../../lib/i18n.tsx";
import { PhoneRoom } from "../room.tsx";
import "./agent.css";

export function PhoneSettingsLoading() {
  const { t } = useI18n();
  return (
    <PhoneRoom parent="/agents">
      <h1 className="ph-room-name">{t("personalAgent.home")}</h1>
      <p className="sr-only" role="status">
        {t("phoneScreens.agent.loading")}
      </p>
      <div className="ph-settings-loading" aria-hidden="true">
        {[52, 208, 156].map((height) => (
          <div key={height} className="ph-group" style={{ height }} />
        ))}
      </div>
    </PhoneRoom>
  );
}
