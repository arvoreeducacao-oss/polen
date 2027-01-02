import { PencilSimpleIcon } from "../../components/icons.tsx";
import { useState } from "react";
import type { AgentSubject, AgentThemeProposal } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useThemeProposal } from "../../screens/agents/personal/themes.tsx";
import { feel } from "../touch.ts";
import { ThemeSheet } from "./theme-sheet.tsx";

export function PhoneThemeProposal({ proposal, subjects }: { proposal: AgentThemeProposal; subjects: AgentSubject[] }) {
  const { t } = useI18n();
  const { themes, pending, failed, subjectsOf, decide, change, drop } = useThemeProposal(proposal, subjects);
  const [editing, setEditing] = useState<number | null>(null);
  const edited = editing === null ? undefined : themes[editing];
  const answer = (accept: boolean) =>
    void decide(accept).then((arrived) => feel(!arrived ? "wrong" : accept ? "done" : "tap"));
  return (
    <section className="ph-ask" aria-labelledby={`${proposal.id}-title`} aria-busy={pending} data-el="themes">
      <h2 id={`${proposal.id}-title`}>{t("personalAgent.proposal.label")}</h2>
      <ul className="ph-proposal">
        {themes.map((theme, index) => (
          <li key={`${proposal.id}-${index}`} className="ph-item">
            <span className="ph-theme-mark pa-emoji" aria-hidden="true">
              {theme.emoji}
            </span>
            <span className="ph-grow">
              <span className="ph-item-title ph-cut">{theme.name}</span>
              <span className="ph-item-line ph-two">{subjectsOf(theme) || t("personalAgent.theme.empty")}</span>
            </span>
            <button
              type="button"
              className="ph-hit"
              aria-label={t("personalAgent.theme.editNamed", { name: theme.name })}
              aria-haspopup="dialog"
              disabled={pending}
              onClick={() => {
                feel("tap");
                setEditing(index);
              }}
            >
              <PencilSimpleIcon size={20} weight="bold" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {failed ? (
        <p className="ph-ask-failed" role="alert">
          {t("personalAgent.theme.failed")}
        </p>
      ) : null}
      <div className="ph-ask-acts">
        <button
          type="button"
          className="ph-bt"
          disabled={pending}
          onClick={() => answer(false)}
          data-el="themes-decline"
        >
          {t("personalAgent.proposal.decline")}
        </button>
        <button
          type="button"
          className="ph-bt go"
          disabled={pending || themes.length === 0}
          onClick={() => answer(true)}
          data-el="themes-accept"
        >
          {t("personalAgent.proposal.accept")}
        </button>
      </div>
      {edited && editing !== null ? (
        <ThemeSheet
          theme={edited}
          title={t("personalAgent.theme.edit")}
          onSave={async (fields) => {
            change(editing, fields);
            setEditing(null);
          }}
          onRemove={async () => {
            drop(editing);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}
