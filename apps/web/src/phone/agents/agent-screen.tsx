import {
  ChartBarIcon,
  DesktopIcon,
  FolderSimpleIcon,
  KeyIcon,
  LightningIcon,
  PlugsConnectedIcon,
  TextAlignLeftIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { useI18n } from "../../lib/i18n.tsx";
import type { AgentPageContext } from "../../screens/agents/agent-frame.tsx";
import { useAgentConnectors, useUpdateAgent } from "../../screens/agents/api.ts";
import { connectorsOf, memberName, ownerOf, placesOf } from "../../screens/agents/model.ts";
import { useMoney } from "../../screens/company/money.ts";
import { PhoneRoom } from "../room.tsx";
import { GoRow, SwitchRow } from "../rows.tsx";
import { agentPartPath, companyAgentsPath } from "./parts.ts";
import { useWhereText } from "./where-text.ts";
import "./agents.css";

export function PhoneAgentPage({ agent, canEdit, canManage }: AgentPageContext) {
  const { t } = useI18n();
  const money = useMoney();
  const where = useWhereText();
  const update = useUpdateAgent(agent.id);
  const connectors = useAgentConnectors(canManage).data;
  const owner = ownerOf(agent);
  const counted = (count: number) => (count > 0 ? String(count) : null);
  const active = agent.status === "active";
  return (
    <PhoneRoom parent={companyAgentsPath}>
      <h1 className="ph-room-name">{agent.name}</h1>
      {agent.description ? <p className="ph-room-line">{agent.description}</p> : null}
      <div className="ph-settings-groups">
        <div className="ph-group">
          <SwitchRow
            label={t("agents.status.active")}
            line={active ? null : t("agents.pausedNotice")}
            on={active}
            disabled={!canEdit || update.isPending}
            onChange={() => update.mutate({ status: active ? "paused" : "active" })}
          />
          <GoRow
            label={t("agents.section.where")}
            value={where(placesOf(agent))}
            to={agentPartPath(agent.slug, "where")}
          />
          <GoRow
            label={t("agents.ownerChip")}
            value={owner ? memberName(owner) : t("agents.noOwner")}
            to={agentPartPath(agent.slug, "team")}
          />
        </div>
        {update.isError ? (
          <p className="ph-error" role="alert">
            {t("prefs.saveFailed")}
          </p>
        ) : null}
        <div className="ph-group">
          <GoRow icon={TextAlignLeftIcon} label={t("agents.section.prompt")} to={agentPartPath(agent.slug, "prompt")} />
          <GoRow
            icon={LightningIcon}
            label={t("agents.section.skills")}
            value={counted(agent.skills.length)}
            to={agentPartPath(agent.slug, "skills")}
          />
          <GoRow
            icon={FolderSimpleIcon}
            label={t("agents.section.driveFolder")}
            to={agentPartPath(agent.slug, "folder")}
          />
          <GoRow
            icon={PlugsConnectedIcon}
            label={t("agents.section.connectors")}
            value={connectors ? counted(connectorsOf(agent, connectors).length) : null}
            to={agentPartPath(agent.slug, "tools")}
          />
          <GoRow
            icon={UsersThreeIcon}
            label={t("agents.section.people")}
            value={counted(agent.members.length)}
            to={agentPartPath(agent.slug, "team")}
          />
          <GoRow
            icon={ChartBarIcon}
            label={t("agents.menu.history")}
            value={t("agents.todayChip", { spent: money(agent.todaySpendMicros) })}
            to={agentPartPath(agent.slug, "history")}
          />
          <GoRow icon={DesktopIcon} label={t("agents.section.computer")} to={agentPartPath(agent.slug, "computer")} />
          <GoRow icon={KeyIcon} label={t("agents.section.api")} to={agentPartPath(agent.slug, "api")} />
        </div>
        {canManage ? null : (
          <p className="ph-agent-note">{t(canEdit ? "agents.editorNotice" : "agents.readOnlyNotice")}</p>
        )}
      </div>
    </PhoneRoom>
  );
}
