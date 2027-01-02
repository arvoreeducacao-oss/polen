import {
  CalendarBlankIcon,
  CheckIcon,
  EnvelopeSimpleIcon,
  HandIcon,
  LinkSimpleIcon,
  PaperPlaneTiltIcon,
} from "@phosphor-icons/react";
import { ChatIcon } from "../../../components/icons.tsx";
import { useId, useState } from "react";
import { isOutsideReads, type AgentSource, type Approval } from "@polen/shared";
import { ApprovalCard, approvalHeading } from "../../../components/approval-card.tsx";
import { ChoiceCard, offersChoices } from "../../../components/choice-card.tsx";
import { OutsideReadsCard } from "../../../components/outside-reads-card.tsx";
import { isWritingStyleApproval, WritingStyleCard } from "../../../components/writing-style-card.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { CardReactions, useLongPress } from "./card-reactions.tsx";
import type { DraftKind } from "./model.ts";
import {
  kindLabel,
  primaryLabel,
  secondary,
  useAgentApproval,
  type AgentApprovalAnswers,
} from "./use-agent-approval.ts";

function KindIcon({ kind }: { kind: DraftKind }) {
  if (kind === "email") return <EnvelopeSimpleIcon size={15} weight="fill" />;
  if (kind === "event") return <CalendarBlankIcon size={15} weight="fill" />;
  if (kind === "message") return <ChatIcon size={15} weight="fill" />;
  return <HandIcon size={15} weight="fill" />;
}

export function AgentApprovalCard({
  approval,
  sources,
  onDecided,
  onReacted,
  onRedraft,
}: {
  approval: Approval;
  sources: AgentSource[];
} & AgentApprovalAnswers) {
  const { t } = useI18n();
  const titleId = useId();
  const { draft, from, always, setAlways, offersAlways, alwaysLabel, sending, failed, allow, refuse, react } =
    useAgentApproval(approval, sources, { onDecided, onReacted, onRedraft });
  const [menu, setMenu] = useState(false);
  const press = useLongPress(() => setMenu(true));
  if (approval.kind !== "tool") return <ApprovalCard approval={approval} onDecided={onDecided} />;
  if (isOutsideReads(approval)) return <OutsideReadsCard approval={approval} look="agent" onDecided={onDecided} />;
  if (offersChoices(approval)) return <ChoiceCard approval={approval} look="agent" onDecided={onDecided} />;
  if (isWritingStyleApproval(approval))
    return <WritingStyleCard approval={approval} onDecided={onDecided} onAdjust={onRedraft} />;
  const heading = approvalHeading(approval, t);
  const label = kindLabel[draft.kind];
  return (
    <div className={menu ? "pa-card-wrap menu" : "pa-card-wrap"} {...press}>
      {menu ? (
        <button
          type="button"
          className="pa-react-scrim"
          aria-label={t("common.close")}
          onClick={() => setMenu(false)}
        />
      ) : null}
      <CardReactions
        big={menu}
        disabled={sending}
        onReact={(reaction) => {
          setMenu(false);
          void react(reaction);
        }}
      />
      <div className={`pa-card k-${draft.kind}`} role="group" aria-labelledby={titleId} data-el="approval-card">
        <div className="pa-card-head">
          <span className="pa-card-tile" aria-hidden="true">
            <KindIcon kind={draft.kind} />
          </span>
          <span className="pa-card-title" id={titleId}>
            {label ? t(label) : heading.subtitle || heading.title}
          </span>
          <span className="pa-card-wait">{t("personalAgent.card.waiting")}</span>
        </div>
        {draft.to ? (
          <div className="pa-card-field">
            {t("personalAgent.card.to")} <b>{draft.to}</b>
          </div>
        ) : null}
        {draft.subject ? (
          <div className="pa-card-field">
            {draft.kind === "event" ? null : `${t("personalAgent.card.subject")} `}
            <b>{draft.subject}</b>
          </div>
        ) : null}
        {draft.when ? (
          <div className="pa-card-field">
            {t("personalAgent.card.when")} <b>{draft.when}</b>
          </div>
        ) : null}
        {draft.fields.map((field) => (
          <div key={field.label} className="pa-card-field">
            {field.label} <b>{field.value}</b>
          </div>
        ))}
        {draft.body ? <div className="pa-card-body">{draft.body}</div> : null}
        {!draft.to && !draft.subject && !draft.body && draft.fields.length === 0 && approval.detail ? (
          <pre className="pa-card-raw">{approval.detail}</pre>
        ) : null}
        {from ? (
          <div className="pa-card-source" data-el="approval-source">
            <LinkSimpleIcon size={13} weight="bold" aria-hidden="true" />
            <span>{t("personalAgent.card.from", { source: from })}</span>
          </div>
        ) : null}
        {failed ? (
          <p className="help err pa-card-error" role="alert">
            {t("personalAgent.card.failed")}
          </p>
        ) : null}
        <div className="pa-card-foot">
          {offersAlways ? (
            <label className="pa-toggle" data-el="next-time">
              <input
                type="checkbox"
                role="switch"
                checked={always}
                onChange={(event) => setAlways(event.target.checked)}
              />
              <span className="pa-switch" aria-hidden="true" />
              {t(alwaysLabel)}
            </label>
          ) : null}
          <span className="pa-card-actions">
            <button
              type="button"
              className="btn sm"
              disabled={sending}
              onClick={() => void refuse()}
              data-el="approval-second"
            >
              {t(secondary[draft.kind].label)}
            </button>
            <button
              type="button"
              className="btn sm p"
              disabled={sending}
              onClick={() => void allow()}
              data-el="approval-primary"
            >
              {draft.kind === "event" ? (
                <CheckIcon size={15} weight="bold" aria-hidden="true" />
              ) : draft.kind === "other" ? null : (
                <PaperPlaneTiltIcon size={15} weight="bold" aria-hidden="true" />
              )}
              {t(primaryLabel[draft.kind])}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
