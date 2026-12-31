import { HandIcon } from "@phosphor-icons/react";
import { useId, useState } from "react";
import type { Approval, ApprovalChoice, ApprovalDecision } from "@polen/shared";
import { api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { Markdown } from "./markdown.tsx";

export function offersChoices(approval: Approval): boolean {
  return (approval.choices?.length ?? 0) > 0;
}

export function orderedChoices(choices: ApprovalChoice[]): {
  primary: ApprovalChoice | null;
  others: ApprovalChoice[];
} {
  const primary = choices.find((choice) => /(^|_)owner_always$/i.test(choice.value)) ?? choices[0] ?? null;
  return { primary, others: choices.filter((choice) => choice !== primary) };
}

const looks = {
  chat: {
    card: "card approval-card choice-card",
    head: "choice-card-head",
    tile: "approval-card-icon",
    title: "approval-card-title",
    wait: null,
    body: "choice-card-body",
    error: "help err choice-card-error",
    actions: "row approval-card-actions",
  },
  agent: {
    card: "pa-card k-choice choice-card",
    head: "pa-card-head",
    tile: "pa-card-tile",
    title: "pa-card-title",
    wait: "pa-card-wait",
    body: "pa-card-body choice-card-body",
    error: "help err pa-card-error",
    actions: "pa-card-foot choice-card-foot",
  },
} as const;

export function ChoiceCard({
  approval,
  look = "chat",
  onDecided,
  send,
  allowOnlyOn = null,
}: {
  approval: Approval;
  look?: keyof typeof looks;
  onDecided?: ((decision: ApprovalDecision) => void) | undefined;
  send?: ((decision: ApprovalDecision) => Promise<unknown>) | undefined;
  allowOnlyOn?: string | null;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const styles = looks[look];
  const offered = allowOnlyOn ? [] : (approval.choices ?? []).slice(0, send ? 1 : undefined);
  const { primary, others } = orderedChoices(offered);

  const decide = async (decision: ApprovalDecision, choice?: string) => {
    setSending(true);
    setFailed(false);
    try {
      await (send ? send(decision) : api.decideApproval(approval.id, decision, choice));
      onDecided?.(decision);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={styles.card} role="group" aria-labelledby={titleId} data-el="choice-card">
      <div className={styles.head}>
        <span className={styles.tile} aria-hidden="true">
          <HandIcon size={15} weight="bold" />
        </span>
        <span className={styles.title} id={titleId}>
          {t("approval.choice.title", { app: approval.source })}
        </span>
        {styles.wait ? <span className={styles.wait}>{t("personalAgent.card.waiting")}</span> : null}
      </div>
      <div className={styles.body}>
        <Markdown text={approval.detail} />
      </div>
      {allowOnlyOn ? (
        <p className="faint choice-card-note">{t("approval.allowOnlyOn", { name: allowOnlyOn })}</p>
      ) : null}
      {failed ? (
        <p className={styles.error} role="alert">
          {t("approval.failed")}
        </p>
      ) : null}
      <div className={styles.actions}>
        <button
          type="button"
          className="btn g sm"
          disabled={sending}
          onClick={() => void decide("deny")}
          data-el="choice-deny"
        >
          {t("approval.choice.deny")}
        </button>
        {others.map((choice) => (
          <button
            key={choice.value}
            type="button"
            className="btn sm"
            disabled={sending}
            onClick={() => void decide("allow_once", choice.value)}
            data-el="choice"
          >
            {choice.label}
          </button>
        ))}
        {primary ? (
          <button
            type="button"
            className="btn p sm"
            disabled={sending}
            onClick={() => void decide("allow_once", primary.value)}
            data-el="choice-primary"
          >
            {primary.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}
