import { EnvelopeSimpleOpenIcon } from "@phosphor-icons/react";
import { HandIcon } from "./icons.tsx";
import { useId, useState } from "react";
import type { Approval, ApprovalDecision } from "@polen/shared";
import { api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";

export function OutsideReadsCard({
  approval,
  look = "chat",
  onDecided,
  send,
  allowOnlyOn = null,
}: {
  approval: Approval;
  look?: "chat" | "agent";
  onDecided?: ((decision: ApprovalDecision) => void) | undefined;
  send?: ((decision: ApprovalDecision) => Promise<unknown>) | undefined;
  allowOnlyOn?: string | null;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const agent = look === "agent";
  const mail = approval.message?.key === "approval.outsideReads.mail";

  const decide = async (decision: ApprovalDecision) => {
    setSending(true);
    setFailed(false);
    try {
      await (send ? send(decision) : api.decideApproval(approval.id, decision));
      onDecided?.(decision);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className={agent ? "pa-card k-choice choice-card" : "card approval-card choice-card"}
      role="group"
      aria-labelledby={titleId}
      data-el="outside-reads-card"
    >
      <div className={agent ? "pa-card-head" : "choice-card-head"}>
        <span className={agent ? "pa-card-tile" : "approval-card-icon"} aria-hidden="true">
          {mail ? <EnvelopeSimpleOpenIcon size={15} weight="bold" /> : <HandIcon size={15} weight="bold" />}
        </span>
        <span className={agent ? "pa-card-title" : "approval-card-title"} id={titleId}>
          {t(mail ? "approval.outsideReads.mail" : "approval.outsideReads.items", { app: approval.source })}
        </span>
      </div>
      <div className={agent ? "pa-card-body choice-card-body" : "choice-card-body"}>
        <div className="prose">
          <p>
            {t(mail ? "approval.outsideReads.mailWhy" : "approval.outsideReads.itemsWhy", { app: approval.source })}
          </p>
          <p>{t("approval.outsideReads.scope")}</p>
        </div>
      </div>
      {allowOnlyOn ? (
        <p className="faint choice-card-note">{t("approval.allowOnlyOn", { name: allowOnlyOn })}</p>
      ) : null}
      {failed ? (
        <p className={agent ? "help err pa-card-error" : "help err choice-card-error"} role="alert">
          {t("approval.failed")}
        </p>
      ) : null}
      <div className={agent ? "pa-card-foot choice-card-foot" : "row approval-card-actions"}>
        <button
          type="button"
          className="btn g sm"
          disabled={sending}
          onClick={() => void decide("deny")}
          data-el="choice-deny"
        >
          {t("approval.outsideReads.deny")}
        </button>
        {allowOnlyOn ? null : (
          <button
            type="button"
            className="btn p sm"
            disabled={sending}
            onClick={() => void decide("allow_always")}
            data-el="choice-primary"
          >
            {t("approval.outsideReads.allow")}
          </button>
        )}
      </div>
    </div>
  );
}
