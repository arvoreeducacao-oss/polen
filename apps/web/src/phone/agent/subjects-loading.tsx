import { useI18n } from "../../lib/i18n.tsx";
import { PhoneRoom } from "../room.tsx";
import { PhoneListSkeleton } from "../states.tsx";
import "./agent.css";

export function PhoneSubjectsLoading() {
  const { t } = useI18n();
  return (
    <PhoneRoom parent="/agents">
      <h1 className="ph-room-name">{t("personalAgent.subjects")}</h1>
      <PhoneListSkeleton label={t("phoneScreens.agent.loading")} />
    </PhoneRoom>
  );
}
