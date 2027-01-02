import { ArrowRightIcon, CheckIcon, XIcon } from "@phosphor-icons/react";
import { ChatCircleTextIcon, EnvelopeSimpleIcon, LockSimpleIcon, PenNibIcon, SparkleIcon } from "./icons.tsx";
import { useId, useState } from "react";
import {
  writingStyleApprovalSource,
  writingStyleCardOf,
  type Approval,
  writingStyleCheckReasons,
  type ApprovalDecision,
  type WritingStyleCheckCard,
  type WritingStyleCheckReason,
  type WritingStyleSourceId,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { api, request } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { ConnectorLogo } from "../screens/personalize/connectors/connector-logo.tsx";
import "./writing-style-card.css";

const sourceNames: Record<WritingStyleSourceId, string> = { gmail: "Gmail", slack: "Slack", whatsapp: "WhatsApp" };
const sourceHelp: Record<WritingStyleSourceId, MessageKey> = {
  gmail: "writingStyle.source.gmail",
  slack: "writingStyle.source.slack",
  whatsapp: "writingStyle.source.whatsapp",
};

const reasonLabels: Record<WritingStyleCheckReason, MessageKey> = {
  formal: "writingStyle.check.reason.formal",
  long: "writingStyle.check.reason.long",
  short: "writingStyle.check.reason.short",
  words: "writingStyle.check.reason.words",
};

export function isWritingStyleApproval(approval: Approval): boolean {
  return approval.source === writingStyleApprovalSource && writingStyleCardOf(approval.detail) !== null;
}

export function WritingStyleCard({
  approval,
  onDecided,
  onAdjust,
  send,
}: {
  approval: Approval;
  onDecided?: (decision: ApprovalDecision) => void;
  onAdjust?: (prefix: string) => void;
  send?: (decision: ApprovalDecision) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const [sending, setSending] = useState<ApprovalDecision | null>(null);
  const [failed, setFailed] = useState(false);
  const [why, setWhy] = useState(false);
  const [reasons, setReasons] = useState<WritingStyleCheckReason[]>([]);
  const [rewrite, setRewrite] = useState("");
  const rewriteId = useId();
  const card = writingStyleCardOf(approval.detail);
  if (!card) return null;

  const decide = async (decision: ApprovalDecision, adjust = false, before?: () => Promise<unknown>) => {
    setSending(decision);
    setFailed(false);
    try {
      await before?.();
      await (send ? send(decision) : api.decideApproval(approval.id, decision));
      onDecided?.(decision);
      if (adjust) onAdjust?.(t("writingStyle.card.adjustPrefix"));
    } catch {
      setFailed(true);
    } finally {
      setSending(null);
    }
  };

  const busy = sending !== null;
  const sendFeedback = (feedback: { skip?: boolean; reasons?: WritingStyleCheckReason[]; rewrite?: string }) => () =>
    request<unknown>("/api/writing-style/feedback", {
      method: "POST",
      body: JSON.stringify({ approvalId: approval.id, ...feedback }),
    });
  const toggleReason = (reason: WritingStyleCheckReason) =>
    setReasons((current) =>
      current.includes(reason) ? current.filter((item) => item !== reason) : [...current, reason],
    );

  if (card.card === "check")
    return (
      <WritingStyleCheck
        card={card}
        titleId={titleId}
        rewriteId={rewriteId}
        busy={busy}
        failed={failed}
        why={why}
        reasons={reasons}
        rewrite={rewrite}
        onRewrite={setRewrite}
        onToggleReason={toggleReason}
        onYes={() => void decide("allow_once")}
        onNo={() => setWhy(true)}
        onSkip={() => void decide("deny", false, sendFeedback({ skip: true }))}
        onNext={() => void decide("deny", false, sendFeedback({ reasons, rewrite }))}
      />
    );

  return (
    <div className="ws-card" role="group" aria-labelledby={titleId} data-el="writing-style-card">
      <div className="ws-card-head">
        <span className="ws-card-tile" aria-hidden="true">
          <PenNibIcon size={15} weight="fill" />
        </span>
        <span className="ws-card-title" id={titleId}>
          {card.card === "offer" ? t("writingStyle.card.offerTitle") : t("writingStyle.title")}
        </span>
        {card.card === "save" ? <span className="ws-card-wait">{t("writingStyle.card.waiting")}</span> : null}
      </div>
      {card.card === "offer" ? (
        <>
          <p className="ws-card-text">{t("writingStyle.card.offerText")}</p>
          {card.sources.map((source) => (
            <div key={source} className="ws-card-source" data-el={`writing-style-source-${source}`}>
              <ConnectorLogo name={sourceNames[source]} catalogId={source} size={16} />
              <div>
                <div className="ws-card-source-name">{sourceNames[source]}</div>
                <div className="ws-card-source-help">{t(sourceHelp[source])}</div>
              </div>
            </div>
          ))}
        </>
      ) : (
        <>
          <ul className="ws-card-traits" data-el="writing-style-traits">
            {card.traits.map((trait) => (
              <li key={trait.title}>
                <CheckIcon size={14} weight="bold" aria-hidden="true" />
                <div>
                  <div>{trait.title}</div>
                  {trait.detail ? <div className="ws-card-trait-detail">{trait.detail}</div> : null}
                </div>
              </li>
            ))}
          </ul>
          {card.example ? (
            <div className="ws-card-example" data-el="writing-style-example">
              <div className="ws-card-example-label">{t("writingStyle.card.example")}</div>
              {card.example}
            </div>
          ) : null}
        </>
      )}
      {failed ? (
        <p className="help err ws-card-error" role="alert">
          {t("writingStyle.card.failed")}
        </p>
      ) : null}
      <div className="ws-card-foot">
        {card.card === "offer" ? (
          <span className="ws-card-lock">
            <LockSimpleIcon size={14} aria-hidden="true" />
            {t("writingStyle.card.private")}
          </span>
        ) : null}
        <span className="ws-card-actions">
          {card.card === "offer" ? (
            <>
              <button
                type="button"
                className="btn sm"
                disabled={busy}
                onClick={() => void decide("deny")}
                data-el="writing-style-later"
              >
                {t("writingStyle.card.notNow")}
              </button>
              <button
                type="button"
                className="btn sm p"
                disabled={busy}
                onClick={() => void decide("allow_once")}
                data-el="writing-style-create"
              >
                <SparkleIcon size={14} weight="bold" aria-hidden="true" />
                {t("writingStyle.card.create")}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn sm"
                disabled={busy}
                onClick={() => void decide("deny")}
                data-el="writing-style-discard"
              >
                {t("writingStyle.card.discard")}
              </button>
              {onAdjust ? (
                <button
                  type="button"
                  className="btn sm"
                  disabled={busy}
                  onClick={() => void decide("deny", true)}
                  data-el="writing-style-adjust"
                >
                  {t("writingStyle.card.adjust")}
                </button>
              ) : null}
              <button
                type="button"
                className="btn sm p"
                disabled={busy}
                onClick={() => void decide("allow_once")}
                data-el="writing-style-save"
              >
                <CheckIcon size={14} weight="bold" aria-hidden="true" />
                {t("writingStyle.card.save")}
              </button>
            </>
          )}
        </span>
      </div>
    </div>
  );
}

export function WritingStyleCheck({
  card,
  titleId,
  rewriteId,
  busy,
  failed,
  why,
  reasons,
  rewrite,
  onRewrite,
  onToggleReason,
  onYes,
  onNo,
  onSkip,
  onNext,
}: {
  card: WritingStyleCheckCard;
  titleId: string;
  rewriteId: string;
  busy: boolean;
  failed: boolean;
  why: boolean;
  reasons: WritingStyleCheckReason[];
  rewrite: string;
  onRewrite: (value: string) => void;
  onToggleReason: (reason: WritingStyleCheckReason) => void;
  onYes: () => void;
  onNo: () => void;
  onSkip: () => void;
  onNext: () => void;
}) {
  const { t } = useI18n();
  const ChannelIcon = card.channel === "email" ? EnvelopeSimpleIcon : ChatCircleTextIcon;
  return (
    <div className="ws-card ws-check" role="group" aria-labelledby={titleId} data-el="writing-style-check">
      <div className="ws-card-head">
        <span className="ws-card-tile" aria-hidden="true">
          <PenNibIcon size={15} weight="fill" />
        </span>
        <span className="ws-card-title" id={titleId}>
          {t("writingStyle.check.title")}
        </span>
        <span className="ws-check-count">{t("writingStyle.check.step", { step: card.step, total: card.total })}</span>
      </div>
      <div
        className="ws-check-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={card.total}
        aria-valuenow={card.step}
        aria-labelledby={titleId}
      >
        {Array.from({ length: card.total }, (_, index) => (
          <span key={index} className={index + 1 < card.step ? "done" : index + 1 === card.step ? "now" : undefined} />
        ))}
      </div>
      <div className="ws-check-context" data-el="writing-style-check-context">
        <ChannelIcon size={14} weight="bold" aria-hidden="true" />
        <span className="sr-only">
          {t(card.channel === "email" ? "writingStyle.check.email" : "writingStyle.check.chat")}
        </span>
        <span>{card.context}</span>
      </div>
      <div className="ws-check-draft" data-el="writing-style-check-draft">
        {card.text}
      </div>
      {why ? (
        <div className="ws-check-why" data-el="writing-style-check-why">
          <div className="ws-check-question">{t("writingStyle.check.why")}</div>
          <div className="ws-check-reasons">
            {writingStyleCheckReasons.map((reason) => {
              const on = reasons.includes(reason);
              return (
                <button
                  key={reason}
                  type="button"
                  className={on ? "ws-check-reason on" : "ws-check-reason"}
                  aria-pressed={on}
                  disabled={busy}
                  onClick={() => onToggleReason(reason)}
                  data-el={`writing-style-reason-${reason}`}
                >
                  {on ? <CheckIcon size={13} weight="bold" aria-hidden="true" /> : null}
                  {t(reasonLabels[reason])}
                </button>
              );
            })}
          </div>
          <label className="ws-check-rewrite" htmlFor={rewriteId}>
            <span>{t("writingStyle.check.rewrite")}</span>
            <textarea
              id={rewriteId}
              rows={2}
              maxLength={1200}
              value={rewrite}
              disabled={busy}
              onChange={(event) => onRewrite(event.target.value)}
            />
          </label>
        </div>
      ) : null}
      {failed ? (
        <p className="help err ws-card-error" role="alert">
          {t("writingStyle.card.failed")}
        </p>
      ) : null}
      <div className="ws-check-foot">
        {why ? (
          <>
            <span className="ws-check-learn">{t("writingStyle.check.learn")}</span>
            <button type="button" className="btn p" disabled={busy} onClick={onNext} data-el="writing-style-check-next">
              {t("writingStyle.check.next")}
              <ArrowRightIcon size={15} weight="bold" aria-hidden="true" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="ws-check-skip"
              disabled={busy}
              onClick={onSkip}
              data-el="writing-style-check-skip"
            >
              {t("writingStyle.check.skip")}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={onNo} data-el="writing-style-check-no">
              <XIcon size={15} weight="bold" aria-hidden="true" />
              {t("writingStyle.check.no")}
            </button>
            <button type="button" className="btn p" disabled={busy} onClick={onYes} data-el="writing-style-check-yes">
              <CheckIcon size={15} weight="bold" aria-hidden="true" />
              {t("writingStyle.check.yes")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
