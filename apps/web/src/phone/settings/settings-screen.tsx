import { BuildingsIcon, SignOutIcon } from "../../components/icons.tsx";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { SettingsPageId, WebSession } from "@polen/shared";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { desktopPlatform } from "../../lib/keyboard.ts";
import { keys, useConnections } from "../../lib/queries.ts";
import { useEndSession, useSessions } from "../../screens/approvals/sessions.ts";
import { useCompanyMe, useConnectorRequests } from "../../screens/company/queries.ts";
import { useCompanySkills, useConnectors, useMemory, useSkills } from "../../screens/personalize/api.ts";
import { customizeLinks, settingsLinksFor } from "../../screens/personalize/settings-links.tsx";
import { connectionName } from "../connection-name.ts";
import { PhoneRoom } from "../room.tsx";
import { GoRow, OpenRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { PersonHead } from "./person-head.tsx";
import { settingsGroups } from "./settings-places.ts";
import "./settings.css";

function usePageValues(): Partial<Record<SettingsPageId, string>> {
  const { t, plural } = useI18n();
  const connections = useConnections().data;
  const connectors = useConnectors().data;
  const skills = useSkills().data;
  const companySkills = useCompanySkills().data;
  const memory = useMemory().data;
  const counted = (count: number | undefined) => (count ? String(count) : undefined);
  const skillsOn = skills
    ? skills.skills.filter(({ enabled }) => enabled).length +
      (companySkills?.skills.filter(({ on, mode }) => on || mode === "always").length ?? 0)
    : undefined;
  return {
    ai: connections
      ? [...new Set(connections.map((connection) => connectionName(t, connection)))].join(", ")
      : undefined,
    connectors: counted(connectors?.connectors.filter(({ enabled }) => enabled).length),
    skills: counted(skillsOn),
    memory: memory
      ? memory.preferences.enabled
        ? plural("phoneScreens.settings.memories", memory.memories.length)
        : t("phoneScreens.settings.memoryOff")
      : undefined,
  };
}

function CompanyGroup() {
  const { t } = useI18n();
  const me = useCompanyMe().data;
  const admin = me?.person.role === "admin";
  const waiting = useConnectorRequests(admin).data?.length ?? 0;
  if (!me) return null;
  const company = me.company.name;
  return (
    <div className="ph-group">
      <GoRow
        icon={BuildingsIcon}
        label={t(admin ? "phoneScreens.settings.manage" : "company.nav.overview", { company })}
        value={waiting > 0 ? t("phoneScreens.settings.waiting", { count: waiting }) : null}
        to="/settings/company"
      />
    </div>
  );
}

function LeaveSheet({ session, onClose }: { session: WebSession; onClose: () => void }) {
  const { t } = useI18n();
  const { end, busy, failed } = useEndSession(session);
  return (
    <Sheet title={t("phoneScreens.settings.leaveQuestion")} onClose={onClose}>
      {(close) => (
        <>
          <p className="ph-page-note">{t("phoneScreens.settings.leaveHelp")}</p>
          {failed ? (
            <p className="ph-error" role="alert">
              {t("sessions.failed")}
            </p>
          ) : null}
          <div className="ph-pair">
            <button type="button" className="ph-bt wide" data-first-focus onClick={close}>
              {t("common.cancel")}
            </button>
            <button type="button" className="ph-bt danger wide" disabled={busy} onClick={() => void end()}>
              {t("phoneScreens.settings.leaveConfirm")}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

function LeaveGroup() {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const stop = useCallback(() => setAsking(false), []);
  const here = useSessions().data?.find(({ current }) => current);
  if (!here) return null;
  return (
    <div className="ph-group">
      <OpenRow icon={SignOutIcon} label={t("phoneScreens.settings.leave")} acts danger onOpen={() => setAsking(true)} />
      {asking ? <LeaveSheet session={here} onClose={stop} /> : null}
    </div>
  );
}

export function PhoneSettingsScreen() {
  const { t } = useI18n();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const values = usePageValues();
  const links = [...customizeLinks, ...settingsLinksFor(me.data?.mode, desktopPlatform() !== null)];
  return (
    <PhoneRoom>
      <h1 className="ph-room-name">{t("settings.title")}</h1>
      <PersonHead />
      <nav className="ph-settings-groups" aria-label={t("settings.title")}>
        {settingsGroups(links).map((group) => (
          <div key={group[0]?.page} className="ph-group">
            {group.map(({ page, to, label, icon }) => (
              <GoRow key={page} icon={icon} label={t(label)} value={values[page]} to={to} />
            ))}
          </div>
        ))}
        <CompanyGroup />
        {me.data?.mode === "server" ? <LeaveGroup /> : null}
      </nav>
    </PhoneRoom>
  );
}
