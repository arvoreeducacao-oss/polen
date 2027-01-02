import type { ReactNode } from "react";
import { Link } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { CompanyAgentsIcon } from "../../components/icons.tsx";
import { PhoneRoom } from "../room.tsx";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { companyAgentsPath } from "./parts.ts";
import "../settings/settings.css";
import "./agents.css";

export function PhoneAgentsLoading({ parent = "/" }: { parent?: string }) {
  const { t } = useI18n();
  return (
    <PhoneRoom parent={parent}>
      {parent === "/" ? <h1 className="ph-room-name">{t("agents.title")}</h1> : null}
      <PhoneListSkeleton label={t("common.loading")} />
    </PhoneRoom>
  );
}

export function PhoneAgentsFailed({
  parent = "/",
  error,
  onRetry,
}: {
  parent?: string;
  error: unknown;
  onRetry: () => Promise<{ isError: boolean }>;
}) {
  const { t } = useI18n();
  return (
    <PhoneRoom parent={parent}>
      <h1 className="ph-room-name">{t("agents.title")}</h1>
      <PhoneListError
        error={error}
        title={t("phoneScreens.agents.failed")}
        text={t("phoneScreens.agents.failedHelp")}
        onRetry={onRetry}
      />
    </PhoneRoom>
  );
}

export function PhoneAgentMissing() {
  const { t } = useI18n();
  return (
    <PhoneRoom parent={companyAgentsPath}>
      <PhoneBlank
        icon={<CompanyAgentsIcon size={30} weight="bold" />}
        title={t("agents.notFound")}
        text={t("agents.notFoundHelp")}
      >
        <Link className="ph-bt go" to={companyAgentsPath}>
          {t("agents.back")}
        </Link>
      </PhoneBlank>
    </PhoneRoom>
  );
}

export function PhoneAgentPart({ parent, children }: { parent: string; children: ReactNode }) {
  return (
    <PhoneRoom parent={parent}>
      <div className="ph-settings ph-agent-part">{children}</div>
    </PhoneRoom>
  );
}
