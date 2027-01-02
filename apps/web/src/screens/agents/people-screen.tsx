import { CircleNotchIcon } from "@phosphor-icons/react";
import { UserPlusIcon, UsersThreeIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useId, useState } from "react";
import type { CompanyAgentRole, CompanyPersonRow } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SelectMenu } from "../../components/select-menu.tsx";
import { EmptyState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { PersonPicker } from "../company/person-picker.tsx";
import { useGroups } from "../company/queries.ts";
import { Dialog, RowMenu } from "../company/ui.tsx";
import { useAgentPage } from "./agent-frame.tsx";
import { useChangeAgentMembers, useUpdateAgent } from "./api.ts";
import { agentRoles, memberName, sortedMembers, type AgentView } from "./model.ts";
import { MemberAvatar, PageHead } from "./parts.tsx";

export const roleLabels: Record<CompanyAgentRole, MessageKey> = {
  owner: "agents.role.owner",
  editor: "agents.role.editor",
  operator: "agents.role.operator",
};

const roleAbilities: Record<CompanyAgentRole, MessageKey> = {
  owner: "agents.can.owner",
  editor: "agents.can.editor",
  operator: "agents.can.operator",
};

export function useRoleOptions() {
  const { t } = useI18n();
  return [{ options: agentRoles.map((role) => ({ value: role, label: t(roleLabels[role]) })) }];
}

export function failureText(error: unknown, t: ReturnType<typeof useI18n>["t"]): string {
  return error instanceof ApiError && error.code === "invalid"
    ? t("agents.people.outsideCompany")
    : t("prefs.saveFailed");
}

function MemberRow({
  agent,
  member,
  canManage,
}: {
  agent: AgentView;
  member: AgentView["members"][number];
  canManage: boolean;
}) {
  const { t } = useI18n();
  const change = useChangeAgentMembers(agent.id);
  const roleOptions = useRoleOptions();
  const name = memberName(member);
  return (
    <div className="ag-row ag-people-grid" role="row">
      <span className="ag-who" role="cell">
        <MemberAvatar member={member} />
        <span className="co-two">
          {name}
          <span>{member.email}</span>
        </span>
      </span>
      <span role="cell">
        {canManage ? (
          <SelectMenu<CompanyAgentRole>
            className="field ag-role"
            label={t("agents.people.roleFor", { name })}
            value={member.role}
            disabled={change.isPending}
            groups={roleOptions}
            onChange={(role) => change.mutate({ put: [{ email: member.email, role }], remove: [] })}
          />
        ) : (
          <span className="ag-role-text">{t(roleLabels[member.role])}</span>
        )}
      </span>
      <span className="muted ag-can ag-hide-narrow" role="cell">
        {t(roleAbilities[member.role])}
        {change.isError ? (
          <span className="help err" role="alert">
            <WarningCircleIcon size={13} />
            {failureText(change.error, t)}
          </span>
        ) : null}
      </span>
      {canManage ? (
        <RowMenu
          label={t("agents.people.menu", { name })}
          busy={change.isPending}
          actions={[
            {
              label: t("agents.people.remove"),
              confirm: t("agents.people.removeConfirm"),
              danger: true,
              onSelect: () => change.mutate({ put: [], remove: [member.email] }),
            },
          ]}
        />
      ) : (
        <span role="cell" />
      )}
    </div>
  );
}

export function AddPersonDialog({ agent, onClose }: { agent: AgentView; onClose: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const change = useChangeAgentMembers(agent.id);
  const roleOptions = useRoleOptions();
  const [person, setPerson] = useState<CompanyPersonRow | null>(null);
  const [role, setRole] = useState<CompanyAgentRole>(agent.members.length === 0 ? "owner" : "operator");
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {t("agents.people.addTitle", { name: agent.name })}
      </h2>
      <div className="co-label ag-dialog-gap">
        <PersonPicker value={person} onChange={setPerson} />
      </div>
      <div className="co-label">
        <span className="lbl">{t("agents.people.addRole")}</span>
        <SelectMenu<CompanyAgentRole>
          fill
          label={t("agents.people.addRole")}
          value={role}
          groups={roleOptions}
          onChange={setRole}
        />
        <span className="help">{t(roleAbilities[role])}</span>
      </div>
      {change.isError ? (
        <p className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {failureText(change.error, t)}
        </p>
      ) : null}
      <div className="dialog-actions">
        <span className="sp" />
        <button className="btn" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          className="btn p"
          disabled={!person || change.isPending}
          onClick={() =>
            person &&
            change.mutate({ put: [{ email: person.email.toLowerCase(), role }], remove: [] }, { onSuccess: onClose })
          }
        >
          {change.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("agents.people.addConfirm")}
        </button>
      </div>
    </Dialog>
  );
}

export function GroupsDialog({ agent, onClose }: { agent: AgentView; onClose: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const groups = useGroups();
  const update = useUpdateAgent(agent.id);
  const [picked, setPicked] = useState<string[]>(agent.groups.map((group) => group.id));
  const toggle = (groupId: string) =>
    setPicked((current) =>
      current.includes(groupId) ? current.filter((item) => item !== groupId) : [...current, groupId],
    );
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {t("agents.groups.dialogTitle", { name: agent.name })}
      </h2>
      <p className="sub2 co-dialog-sub">{t("agents.groups.help")}</p>
      {groups.isLoading ? (
        <span className="skeleton" style={{ width: 220 }} />
      ) : groups.data?.length ? (
        <div className="co-group-picks">
          {groups.data.map((group) => (
            <label key={group.id} className={`chip${picked.includes(group.id) ? " s" : ""}`}>
              <input type="checkbox" checked={picked.includes(group.id)} onChange={() => toggle(group.id)} />
              {group.name}
            </label>
          ))}
        </div>
      ) : (
        <p className="faint co-small">{groups.error ? t("common.somethingWrong") : t("agents.groups.empty")}</p>
      )}
      {update.isError ? (
        <p className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </p>
      ) : null}
      <div className="dialog-actions">
        <span className="sp" />
        <button className="btn" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          className="btn p"
          disabled={update.isPending || !groups.data}
          onClick={() => update.mutate({ groupIds: picked }, { onSuccess: onClose })}
        >
          {update.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("common.save")}
        </button>
      </div>
    </Dialog>
  );
}

export function AgentPeopleScreen() {
  const { t } = useI18n();
  const { agent, canManage } = useAgentPage();
  const [adding, setAdding] = useState(false);
  const members = sortedMembers(agent);

  return (
    <div className="ag-pane ag-pane-wide">
      <PageHead
        title={t("agents.menu.people")}
        subtitle={t("agents.people.subtitle")}
        actions={
          canManage ? (
            <button className="btn sm" onClick={() => setAdding(true)}>
              <UserPlusIcon size={14} />
              {t("agents.people.add")}
            </button>
          ) : undefined
        }
      />
      {members.length === 0 ? (
        <EmptyState icon={<UsersThreeIcon size={26} />} title={t("agents.people.empty")}>
          {canManage ? (
            <>
              <p className="sub2">{t("agents.people.emptyHelp")}</p>
              <button className="btn p" onClick={() => setAdding(true)}>
                <UserPlusIcon size={15} />
                {t("agents.people.add")}
              </button>
            </>
          ) : null}
        </EmptyState>
      ) : (
        <div className="card ag-table" role="table" aria-label={t("agents.menu.people")}>
          <div className="ag-row ag-head ag-people-grid" role="row">
            <span role="columnheader">{t("agents.people.colPerson")}</span>
            <span role="columnheader">{t("agents.people.colRole")}</span>
            <span role="columnheader" className="ag-hide-narrow">
              {t("agents.people.colCan")}
            </span>
            <span role="columnheader" />
          </div>
          {members.map((member) => (
            <MemberRow key={member.email} agent={agent} member={member} canManage={canManage} />
          ))}
        </div>
      )}
      {adding ? <AddPersonDialog agent={agent} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
