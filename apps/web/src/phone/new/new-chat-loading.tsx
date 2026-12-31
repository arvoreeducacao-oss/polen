import type { ReactNode } from "react";
import { Rastro } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { DockSkeleton } from "../agent/agent-loading.tsx";
import { PhoneRoom } from "../room.tsx";
import "./new-chat.css";

export function PhoneNewChatLoading({ menu }: { menu: ReactNode }) {
  const { t } = useI18n();
  return (
    <PhoneRoom top={<div className="ph-form-top">{menu}</div>} dock={<DockSkeleton />}>
      <p className="sr-only" role="status">
        {t("common.loading")}
      </p>
      <div className="ph-opening">
        <Rastro size={46} />
      </div>
    </PhoneRoom>
  );
}
