import { CircleNotchIcon, PlusIcon } from "@phosphor-icons/react";
import { BookOpenIcon } from "../../components/icons.tsx";
import { useId, useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Dialog, RowMenu } from "../company/ui.tsx";
import { useCompanyMe } from "../company/queries.ts";
import { useAgentScope, useAgentSkills, useCompanySkills } from "./api.ts";
import type { AgentView } from "./model.ts";
import { SaveFailed, SectionHead } from "./parts.tsx";

function useSkillChoices() {
  const admin = useAgentScope() === "admin";
  const all = useCompanySkills(admin);
  const me = useCompanyMe();
  const data: { id: string; name: string; description: string }[] | undefined = admin ? all.data : me.data?.skills;
  return {
    admin,
    data,
    isLoading: admin ? all.isLoading : me.isLoading,
    error: admin ? all.error : me.error,
    refetch: () => void (admin ? all.refetch() : me.refetch()),
  };
}

function AddSkillDialog({ agent, onClose }: { agent: AgentView; onClose: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const skills = useSkillChoices();
  const link = useAgentSkills(agent.id);
  const linked = new Set(agent.skills.map((skill) => skill.id));
  const available = (skills.data ?? []).filter((skill) => !linked.has(skill.id));
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = available.find((skill) => skill.id === picked) ?? available[0] ?? null;
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {t("agents.skills.addTitle", { name: agent.name })}
      </h2>
      <p className="sub2 co-dialog-sub">{t(skills.admin ? "agents.skills.addHelp" : "agents.skills.addHelpTeam")}</p>
      {skills.isLoading ? (
        <span className="skeleton" style={{ width: 260, height: 44 }} role="status" aria-label={t("common.loading")} />
      ) : skills.error ? (
        <p className="help err" role="alert">
          {t("common.somethingWrong")}{" "}
          <button className="btn sm" onClick={skills.refetch}>
            {t("common.retry")}
          </button>
        </p>
      ) : available.length === 0 ? (
        <p className="faint co-small">{t("agents.skills.addEmpty")}</p>
      ) : (
        <div className="ag-pick-list" role="radiogroup" aria-labelledby={titleId}>
          {available.map((skill) => (
            <label key={skill.id} className={`ag-pick${chosen?.id === skill.id ? " on" : ""}`}>
              <input
                type="radio"
                name="agent-skill"
                checked={chosen?.id === skill.id}
                onChange={() => setPicked(skill.id)}
              />
              <span className="ag-logo">
                <BookOpenIcon size={15} />
              </span>
              <span className="co-two ag-grow">
                {skill.name}
                {skill.description ? <span>{skill.description}</span> : null}
              </span>
            </label>
          ))}
        </div>
      )}
      {link.isError ? <SaveFailed text={t("prefs.saveFailed")} /> : null}
      <div className="dialog-actions">
        <span className="sp" />
        <button className="btn" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          className="btn p"
          disabled={!chosen || link.isPending}
          onClick={() =>
            chosen && link.mutate([...agent.skills.map((skill) => skill.id), chosen.id], { onSuccess: onClose })
          }
        >
          {link.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("agents.skills.addConfirm")}
        </button>
      </div>
    </Dialog>
  );
}

export function SkillsSection({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t } = useI18n();
  const update = useAgentSkills(agent.id);
  const [adding, setAdding] = useState(false);
  return (
    <section className="ag-sec" data-section="skills" aria-labelledby="ag-sec-skills">
      <SectionHead
        id="ag-sec-skills"
        title={t("agents.section.skills")}
        actions={
          canEdit ? (
            <button className="btn sm" onClick={() => setAdding(true)}>
              <PlusIcon size={14} />
              {t("agents.skills.add")}
            </button>
          ) : null
        }
      />
      <div className="card ag-lines">
        {agent.skills.length === 0 ? (
          <div className="ag-pad">
            <div className="ag-line-title">{t("agents.skills.empty")}</div>
            <p className="faint co-small ag-empty-help">{t("agents.skills.emptyHelp")}</p>
          </div>
        ) : (
          agent.skills.map((skill) => (
            <div key={skill.id} className="ag-line ag-line-skill">
              <span className="ag-line-icon" aria-hidden="true">
                <BookOpenIcon size={16} />
              </span>
              <span className="ag-line-text">
                <span className="ag-line-title">{skill.name}</span>
                {skill.description ? <span className="ag-line-sub">{skill.description}</span> : null}
              </span>
              {canEdit ? (
                <RowMenu
                  label={t("agents.skills.menu", { name: skill.name })}
                  busy={update.isPending}
                  actions={[
                    {
                      label: t("agents.skills.remove"),
                      confirm: t("agents.skills.removeConfirm"),
                      danger: true,
                      onSelect: () =>
                        update.mutate(agent.skills.filter((item) => item.id !== skill.id).map((item) => item.id)),
                    },
                  ]}
                />
              ) : null}
            </div>
          ))
        )}
        {update.isError ? (
          <div className="ag-pad">
            <SaveFailed text={t("prefs.saveFailed")} />
          </div>
        ) : null}
      </div>
      {adding ? <AddSkillDialog agent={agent} onClose={() => setAdding(false)} /> : null}
    </section>
  );
}
