import type { ReactNode } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { PhoneRoom } from "../room.tsx";
import "../chat/chat.css";
import "../composer/phone-composer.css";
import "./agent.css";

export function AgentName({ menu, status, children }: { menu: ReactNode; status?: ReactNode; children?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="ph-agent-name">
      {menu}
      <div className="ph-grow">
        <h1 className="ph-cut">{t("phoneScreens.nav.agent")}</h1>
        {status}
      </div>
      {children}
    </div>
  );
}

export function HeardSkeleton() {
  return (
    <div className="ph-thread ph-agent-thread" aria-hidden="true">
      <span className="skeleton ph-skeleton-heard" style={{ width: "76%", height: 112 }} />
      <span className="skeleton ph-skeleton-said" />
      <span className="skeleton ph-skeleton-heard" style={{ width: "88%", height: 176 }} />
    </div>
  );
}

export function DockSkeleton() {
  return (
    <div className="ph-bar-dock" data-bar="true" aria-hidden="true">
      <div className="ph-box ph-box-loading">
        <span className="skeleton" />
      </div>
    </div>
  );
}

export function PhoneAgentLoading({ menu }: { menu: ReactNode }) {
  const { t } = useI18n();
  return (
    <PhoneRoom
      className="ph-agent"
      top={
        <div className="ph-agent-head">
          <AgentName menu={menu} />
          <div className="ph-agent-loading" aria-hidden="true">
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        </div>
      }
      dock={<DockSkeleton />}
    >
      <p className="sr-only" role="status">
        {t("phoneScreens.agent.loading")}
      </p>
      <HeardSkeleton />
    </PhoneRoom>
  );
}
