import { useI18n } from "../../lib/i18n.tsx";
import { PhoneRoom } from "../room.tsx";
import { HeardSkeleton } from "./agent-loading.tsx";
import { subjectsPath } from "./paths.ts";
import "../chat/chat.css";
import "../composer/phone-composer.css";
import "./agent.css";

export function BoxSkeleton() {
  return (
    <div className="ph-box ph-box-loading" aria-hidden="true">
      <span className="skeleton" />
    </div>
  );
}

export function InsideLoading({
  title,
  parent = subjectsPath,
  talks = true,
}: {
  title?: string;
  parent?: string;
  talks?: boolean;
}) {
  const { t } = useI18n();
  return (
    <PhoneRoom parent={parent} className="ph-agent" dock={talks ? <BoxSkeleton /> : null}>
      <p className="sr-only" role="status">
        {t("phoneScreens.agent.loading")}
      </p>
      <div className="ph-inside-loading">
        {title ? (
          <h1 className="ph-inside-name">{title}</h1>
        ) : (
          <span className="skeleton ph-inside-name-loading" aria-hidden="true" />
        )}
        <span className="skeleton ph-inside-line-loading" aria-hidden="true" />
      </div>
      <HeardSkeleton />
    </PhoneRoom>
  );
}
