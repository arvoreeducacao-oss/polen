import { CircleNotchIcon, TextAlignLeftIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useState, type KeyboardEvent } from "react";
import { maxAgentInstructionsChars } from "@polen/shared";
import { EmptyState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useAgentPage } from "./agent-frame.tsx";
import type { AgentView } from "./model.ts";
import { useUpdateAgent } from "./api.ts";
import { PageHead } from "./parts.tsx";

function PromptEditor({ agent, instructions }: { agent: AgentView; instructions: string }) {
  const { t, locale } = useI18n();
  const update = useUpdateAgent(agent.id);
  const [draft, setDraft] = useState(instructions);
  const [base, setBase] = useState(instructions);
  if (instructions !== base) {
    if (draft === base) setDraft(instructions);
    setBase(instructions);
  }
  const dirty = draft !== instructions;
  const count = new Intl.NumberFormat(locale);

  const save = () => {
    if (!dirty || update.isPending) return;
    update.mutate({ instructions: draft });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      save();
    }
  };

  return (
    <div className="ag-prompt">
      <div className="ag-prompt-main">
        <PageHead title={t("agents.menu.prompt")} subtitle={t("agents.prompt.subtitle")} />
        <div className="card ag-editor">
          <div className="ag-editor-bar">
            <span className="faint co-small">
              {t("agents.prompt.chars", {
                count: count.format(draft.length),
                max: count.format(maxAgentInstructionsChars),
              })}
            </span>
            <span className="sp" />
            {dirty ? (
              <span className="co-small ag-unsaved">{t("agents.prompt.unsaved")}</span>
            ) : (
              <span className="faint co-small ag-saved">
                <CheckCircleIcon size={13} />
                {t("agents.prompt.saved")}
              </span>
            )}
          </div>
          <textarea
            className="ag-editor-text"
            value={draft}
            maxLength={maxAgentInstructionsChars}
            spellCheck
            aria-label={t("agents.prompt.label", { name: agent.name })}
            placeholder={t("agents.prompt.placeholder")}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
        </div>
        <div className="row ag-editor-actions">
          <button className="btn p" disabled={!dirty || update.isPending} onClick={save}>
            {update.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("common.save")}
          </button>
          {dirty ? (
            <button className="btn g" disabled={update.isPending} onClick={() => setDraft(instructions)}>
              {t("agents.prompt.discard")}
            </button>
          ) : null}
          {update.isError ? (
            <span className="help err" role="alert" style={{ marginTop: 0 }}>
              <WarningCircleIcon size={14} />
              {t("prefs.saveFailed")}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function AgentPromptScreen() {
  const { t } = useI18n();
  const { agent } = useAgentPage();
  if (agent.instructions === null)
    return (
      <div className="ag-pane ag-pane-narrow">
        <PageHead title={t("agents.menu.prompt")} subtitle={t("agents.prompt.subtitle")} />
        <EmptyState icon={<TextAlignLeftIcon size={26} />} title={t("agents.prompt.hidden")} />
      </div>
    );
  return <PromptEditor key={agent.id} agent={agent} instructions={agent.instructions} />;
}
