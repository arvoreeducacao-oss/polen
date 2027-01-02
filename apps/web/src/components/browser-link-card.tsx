import { CheckIcon } from "@phosphor-icons/react";
import { ArrowSquareOutIcon, BrowserIcon, PuzzlePieceIcon, ShieldCheckIcon } from "./icons.tsx";
import { useEffect, useState } from "react";
import type { Approval, ApprovalDecision } from "@polen/shared";
import { browserCanLink, rememberLinkResume, takeLinkResume } from "../lib/browser-link.ts";
import { api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { LinkSteps, linkFailureText, openExtensionStore, useBrowserLinkFlow } from "./browser-link-flow.tsx";

export function BrowserLinkCard({
  approval,
  onDecided,
  send,
  canLink = browserCanLink(),
}: {
  approval: Approval;
  onDecided?: (decision: ApprovalDecision) => void;
  send?: (decision: ApprovalDecision) => Promise<unknown>;
  canLink?: boolean;
}) {
  const { t } = useI18n();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);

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

  const flow = useBrowserLinkFlow(() => void decide("allow_once"));
  const { phase, failure } = flow.state;
  const { start } = flow;

  useEffect(() => {
    if (canLink && takeLinkResume(approval.id)) start();
  }, [approval.id, canLink, start]);

  const reason = approval.detail.trim();
  const busy = phase !== "idle";
  const title =
    phase === "missing"
      ? t("code.userBrowser.link.missing.title")
      : phase === "idle"
        ? t("code.userBrowser.link.title")
        : t("code.userBrowser.link.confirm.title");
  const subtitle =
    phase === "missing"
      ? t("code.userBrowser.link.missing.subtitle")
      : phase === "idle"
        ? t("code.userBrowser.link.where")
        : t("code.userBrowser.link.confirm.subtitle", { site: globalThis.location?.host ?? "" });
  const Icon = phase === "missing" ? PuzzlePieceIcon : phase === "idle" ? BrowserIcon : ShieldCheckIcon;

  const cancel = () => {
    flow.cancel();
    void decide("deny");
  };

  return (
    <div
      className="card approval-card"
      role={busy ? "status" : "alertdialog"}
      aria-labelledby={`${approval.id}-title`}
      data-el="link-browser-card"
    >
      <div className="approval-card-body">
        <div className="approval-card-head">
          <span className="approval-card-icon" aria-hidden="true">
            <Icon size={18} />
          </span>
          <div className="approval-card-text">
            <div className="approval-card-title" id={`${approval.id}-title`}>
              {title}
            </div>
            <div className="approval-card-what">{subtitle}</div>
          </div>
        </div>
        {busy ? (
          <LinkSteps phase={phase} />
        ) : (
          <>
            {reason ? (
              <p className="approval-card-reason" data-el="setup-reason">
                {t("code.userBrowser.setup.for", { reason })}
              </p>
            ) : null}
            {canLink ? (
              <ul className="approval-card-points" data-el="setup-points">
                {[
                  t("code.userBrowser.setup.tabs"),
                  t("code.userBrowser.setup.asks"),
                  t("code.userBrowser.setup.secrets"),
                ].map((point) => (
                  <li key={point}>
                    <CheckIcon size={15} aria-hidden="true" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="approval-card-reason" data-el="link-unsupported">
                {t("code.userBrowser.link.unsupported")}
              </p>
            )}
          </>
        )}
        {failure ? (
          <p className="help err" role="alert">
            {t(linkFailureText[failure])}
          </p>
        ) : null}
        {failed ? (
          <p className="help err" role="alert">
            {t("approval.failed")}
          </p>
        ) : null}
      </div>
      <div className="row approval-card-actions">
        {phase === "idle" && canLink ? (
          <button
            type="button"
            className="btn p sm approval-card-allow"
            disabled={sending}
            onClick={start}
            data-el="link-allow"
          >
            {failure ? t("code.userBrowser.link.retry") : t("code.userBrowser.link.allow")}
          </button>
        ) : null}
        {phase === "missing" ? (
          <>
            <button
              type="button"
              className="btn p sm"
              onClick={() => {
                rememberLinkResume(approval.id);
                globalThis.location?.reload();
              }}
              data-el="link-added"
            >
              {t("code.userBrowser.link.added")}
            </button>
            <button type="button" className="btn sm" onClick={openExtensionStore} data-el="link-reopen">
              <ArrowSquareOutIcon size={14} aria-hidden="true" />
              {t("code.userBrowser.step.reopen")}
            </button>
          </>
        ) : null}
        <button
          type="button"
          className="btn g sm approval-card-deny approval-card-quiet"
          disabled={sending}
          onClick={cancel}
          data-el="link-deny"
        >
          {busy ? t("code.userBrowser.step.cancel") : t("code.userBrowser.setup.notNow")}
        </button>
      </div>
    </div>
  );
}
