import { PlusIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Link } from "react-router";
import type { CompanyAgentRole } from "@polen/shared";
import { SelectMenu } from "../../components/select-menu.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useChangeAgentMembers } from "./api.ts";
import { memberName, sortedMembers, type AgentView } from "./model.ts";
import { MemberAvatar, SaveFailed, SectionHead } from "./parts.tsx";
import { AddPersonDialog, GroupsDialog, failureText, roleLabels, useRoleOptions } from "./people-screen.tsx";

function PersonLine({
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
    <div className="ag-person">
      <MemberAvatar member={member} />
      <span className="ag-person-name co-ellipsis">{name}</span>
      {canManage ? (
        <SelectMenu<CompanyAgentRole>
          className="ag-inline-select ag-role-select"
          label={t("agents.people.roleFor", { name })}
          value={member.role}
          disabled={change.isPending}
          groups={roleOptions}
          onChange={(role) => change.mutate({ put: [{ email: member.email, role }], remove: [] })}
        />
      ) : (
        <span className="ag-role-text">{t(roleLabels[member.role])}</span>
      )}
      {change.isError ? <SaveFailed text={failureText(change.error, t)} /> : null}
    </div>
  );
}

export function PeopleSection({ agent, canManage }: { agent: AgentView; canManage: boolean }) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const [editingGroups, setEditingGroups] = useState(false);
  const members = sortedMembers(agent);
  return (
    <section className="ag-sec" data-section="people" aria-labelledby="ag-sec-people">
      <SectionHead
        id="ag-sec-people"
        title={t("agents.section.people")}
        actions={
          canManage ? (
            <>
              <Link to={`/agents/${agent.slug}/people`} className="btn sm g">
                {t("agents.people.manage")}
              </Link>
              <button className="btn sm" onClick={() => setAdding(true)}>
                <PlusIcon size={14} />
                {t("agents.people.add")}
              </button>
            </>
          ) : null
        }
      />
      <div className="card ag-lines">
        {members.length === 0 ? (
          <div className="ag-pad">
            <div className="ag-line-title">{t("agents.people.empty")}</div>
            {canManage ? <p className="faint co-small ag-empty-help">{t("agents.people.emptyHelp")}</p> : null}
          </div>
        ) : (
          members.map((member) => <PersonLine key={member.email} agent={agent} member={member} canManage={canManage} />)
        )}
        <div className="ag-groups">
          <span className="muted">{t("agents.groups.title")}</span>
          <b className="co-ellipsis">
            {agent.groups.length > 0 ? agent.groups.map((group) => group.name).join(", ") : t("agents.groups.none")}
          </b>
          <span className="sp" />
          {canManage ? (
            <button className="btn sm g" onClick={() => setEditingGroups(true)}>
              {t("agents.groups.change")}
            </button>
          ) : null}
        </div>
      </div>
      {adding ? <AddPersonDialog agent={agent} onClose={() => setAdding(false)} /> : null}
      {editingGroups ? <GroupsDialog agent={agent} onClose={() => setEditingGroups(false)} /> : null}
    </section>
  );
}
