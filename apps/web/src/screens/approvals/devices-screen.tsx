import { useState } from "react";
import { desktopTakesAllowFromCloud } from "@polen/shared";
import { ApprovalCard } from "../../components/approval-card.tsx";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { DesktopDownloadSection } from "../desktop-release/download-section.tsx";
import { runningDesktop } from "../desktop-release/release.ts";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { useCloseAnsweredNotifications, usePendingApprovals, useRelayedApprovals } from "./pending.ts";
import { EmailNotifications } from "./email-notifications.tsx";
import { PushSwitch } from "./push-switch.tsx";
import { DesktopsCard, PhoneLinkCard } from "./relay-cards.tsx";
import { SessionsCard } from "./sessions-card.tsx";
import "./approvals.css";

export function DevicesScreen() {
  const { t } = useI18n();
  const [decided, setDecided] = useState<Set<string>>(() => new Set());
  const pending = usePendingApprovals();
  const { me, server, relayed } = useRelayedApprovals();
  const desktops = (relayed.data ?? [])
    .map((desktop) => ({ ...desktop, approvals: desktop.approvals.filter((approval) => !decided.has(approval.id)) }))
    .filter((desktop) => desktop.approvals.length > 0);
  const waitingIds = [
    ...(pending.data ?? []).filter((approval) => approval.status === "pending").map((approval) => approval.id),
    ...desktops.flatMap((desktop) => desktop.approvals.map((approval) => approval.id)),
  ];
  useCloseAnsweredNotifications(Boolean(pending.data) && (!server || Boolean(relayed.data)), waitingIds);

  return (
    <SettingsPage title={t("devices.title")} help={<p>{t("devices.intro")}</p>}>
      <div className="narrow">
        <PushSwitch />
        <EmailNotifications />
        {desktops.length > 0 ? (
          <div className="settings-section">
            <h2 className="h2">{t("devices.requests")}</h2>
            <p className="sub2" style={{ margin: "2px 0 12px" }}>
              {t("devices.requestsHelp")}
            </p>
            {desktops.map((desktop) => (
              <div key={desktop.id} className="approvals-desktop">
                <h3 className="sub2 approvals-desktop-name">{t("relay.desktop.on", { name: desktop.name })}</h3>
                <div className="approvals-list">
                  {desktop.approvals.map((approval) => (
                    <ApprovalCard
                      key={approval.id}
                      approval={approval}
                      send={(decision) => api.decideRelayed(desktop.id, approval.id, decision)}
                      allowOnlyOn={desktopTakesAllowFromCloud(approval.kind) ? null : desktop.name}
                      onDecided={() => {
                        setDecided((current) => new Set(current).add(approval.id));
                        void relayed.refetch();
                      }}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {server ? <SessionsCard /> : null}
        {server && !runningDesktop() ? <DesktopDownloadSection /> : null}
        {me.data ? server ? <DesktopsCard /> : <PhoneLinkCard /> : null}
      </div>
    </SettingsPage>
  );
}
