import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { HelpTip } from "../../components/help-tip.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { PhoneRoom } from "../room.tsx";
import { PhoneListSkeleton } from "../states.tsx";
import { settingsParent } from "./settings-places.ts";
import "./settings.css";

export function PhoneSettingsPage({
  title,
  help,
  actions,
  children,
}: {
  title: string;
  help?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  return (
    <PhoneRoom parent={settingsParent(pathname)}>
      <div className="ph-settings-head">
        <h1 className="ph-room-name">{title}</h1>
        {help ? <HelpTip label={t("common.helpAbout", { topic: title })}>{help}</HelpTip> : null}
      </div>
      <div className="ph-settings">
        {actions ? <div className="ph-settings-acts">{actions}</div> : null}
        {children}
      </div>
    </PhoneRoom>
  );
}

export function PhoneSettingsLoading() {
  const { t } = useI18n();
  const { pathname } = useLocation();
  return (
    <PhoneRoom parent={settingsParent(pathname)}>
      <PhoneListSkeleton label={t("common.loading")} />
    </PhoneRoom>
  );
}
