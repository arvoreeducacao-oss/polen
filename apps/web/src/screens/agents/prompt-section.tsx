import { CheckCircleIcon, PencilSimpleIcon } from "../../components/icons.tsx";
import { Link } from "react-router";
import { maxAgentInstructionsChars } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import type { AgentView } from "./model.ts";
import { SectionHead } from "./parts.tsx";

export function PromptSection({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t, locale } = useI18n();
  const count = new Intl.NumberFormat(locale);
  const text = agent.instructions;
  const written = text !== null && text.trim().length > 0;
  return (
    <section className="ag-sec" data-section="prompt" aria-labelledby="ag-sec-prompt">
      <SectionHead
        id="ag-sec-prompt"
        title={t("agents.section.prompt")}
        meta={
          text !== null ? (
            <>
              <CheckCircleIcon size={14} className="ag-ok-ink" aria-hidden="true" />
              {t("agents.prompt.savedCount", {
                count: count.format(text.length),
                max: count.format(maxAgentInstructionsChars),
              })}
            </>
          ) : null
        }
      />
      <div className="card ag-prompt-card">
        {text === null ? (
          <p className="faint co-small ag-pad">{t("agents.prompt.hidden")}</p>
        ) : written ? (
          <div
            className="ag-prompt-box"
            tabIndex={0}
            role="region"
            aria-label={t("agents.prompt.label", { name: agent.name })}
          >
            {text}
          </div>
        ) : (
          <p className="faint co-small ag-pad">{t("agents.prompt.empty")}</p>
        )}
        {canEdit ? (
          <div className="ag-prompt-foot">
            <Link to={`/agents/${agent.slug}/prompt`} className="btn sm">
              <PencilSimpleIcon size={14} />
              {t("agents.prompt.edit")}
            </Link>
          </div>
        ) : null}
      </div>
    </section>
  );
}
