import { useState } from "react";
import { useSearchParams } from "react-router";
import type { Approval, ApprovalDecision, ConnectPromptAction } from "@polen/shared";
import { ApiError } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { companyApi } from "../screens/company/api.ts";
import { useCompanyMe } from "../screens/company/queries.ts";
import { personalizeApi } from "../screens/personalize/api.ts";
import { ConnectorLogo } from "../screens/personalize/connectors/connector-logo.tsx";

type Problem = "failed" | "ask_failed" | "already_allowed";

export function ConnectPromptCard({
  approval,
  onDecided,
  send,
}: {
  approval: Approval;
  onDecided?: (decision: ApprovalDecision) => void;
  send?: (decision: ApprovalDecision) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const companyName = useCompanyMe().data?.company.name ?? null;
  const [busy, setBusy] = useState<ConnectPromptAction | null>(null);
  const [problem, setProblem] = useState<Problem | null>(params.get("signIn") === "failed" ? "failed" : null);
  const connector = approval.connector;
  if (!connector) return null;
  const name = connector.name;
  const blocked = connector.state !== "connect";
  const relayed = Boolean(send);
  const wider = connector.cause === "wider_access";

  const askAdmin = async (): Promise<boolean> => {
    if (!connector.url) return false;
    try {
      await companyApi.askConnector({ name, url: connector.url });
      return true;
    } catch (error) {
      setProblem(error instanceof ApiError && error.code === "already_allowed" ? "already_allowed" : "ask_failed");
      return false;
    }
  };

  const act = async (action: ConnectPromptAction) => {
    setBusy(action);
    setProblem(null);
    let leaving = false;
    try {
      if (relayed && send) {
        await send("deny");
        onDecided?.("deny");
        return;
      }
      if (action === "asked" && !(await askAdmin())) return;
      const result = await personalizeApi.connectPrompt(approval.id, action);
      if (result.status === "needs_auth" && result.authUrl && /^https?:\/\//.test(result.authUrl)) {
        leaving = true;
        window.location.assign(result.authUrl);
        return;
      }
      if (result.status === "error" || result.status === "needs_auth") {
        setProblem("failed");
        return;
      }
      onDecided?.(result.status === "connected" ? "allow_once" : "deny");
    } catch {
      setProblem(action === "asked" ? "ask_failed" : "failed");
    } finally {
      if (!leaving) setBusy(null);
    }
  };

  const title = blocked
    ? companyName
      ? t("connectPrompt.blockedTitle", { name, company: companyName })
      : t("connectPrompt.blockedTitleNoCompany", { name })
    : wider
      ? t("connectPrompt.widerTitle", { name })
      : t("connectPrompt.title", { name });
  const what = wider
    ? t("connectPrompt.widerAccess", { name })
    : connector.cause === "signed_out"
      ? t("connectPrompt.signedOut", { name })
      : connector.reason;
  const note = relayed
    ? t("connectPrompt.onComputer")
    : !blocked
      ? t(wider ? "connectPrompt.widerNote" : "connectPrompt.note", { name })
      : connector.url
        ? t("connectPrompt.blockedNote")
        : t("connectPrompt.blockedNoAsk");
  const problemText =
    problem === "already_allowed"
      ? t("connectors.askAlreadyAllowed")
      : problem === "ask_failed"
        ? t("connectors.askFailed")
        : problem === "failed"
          ? t(wider ? "connectPrompt.widerFailed" : "connectPrompt.failed", { name })
          : null;

  return (
    <div
      className="card approval-card connect-card"
      role="alertdialog"
      aria-labelledby={`${approval.id}-title`}
      data-el="connect-card"
    >
      <div className="approval-card-body">
        <div className="approval-card-head">
          <span className="approval-card-icon connect-card-logo" aria-hidden="true">
            <ConnectorLogo name={name} catalogId={connector.catalogId} url={connector.url} size={18} />
          </span>
          <div className="approval-card-text">
            <div className="approval-card-title" id={`${approval.id}-title`}>
              {title}
            </div>
            {what ? <div className="approval-card-what">{what}</div> : null}
          </div>
        </div>
        <div className="faint approval-card-note">{note}</div>
        {problemText ? (
          <p className="help err" role="alert">
            {problemText}
          </p>
        ) : null}
      </div>
      <div className="row approval-card-actions">
        {!relayed && !blocked ? (
          <button
            className="btn p sm connect-card-go"
            disabled={busy !== null}
            onClick={() => void act("connect")}
            data-el="connect"
          >
            <ConnectorLogo name={name} catalogId={connector.catalogId} url={connector.url} size={14} />
            {busy === "connect"
              ? t("connectPrompt.connecting")
              : t(wider ? "connectPrompt.widerConnect" : "connectPrompt.connect", { name })}
          </button>
        ) : null}
        {!relayed && blocked && connector.url ? (
          <button className="btn p sm" disabled={busy !== null} onClick={() => void act("asked")} data-el="ask-admin">
            {t("connectors.ask")}
          </button>
        ) : null}
        <button
          className="btn g sm connect-card-later"
          disabled={busy !== null}
          onClick={() => void act("not_now")}
          data-el="not-now"
        >
          {t("connectPrompt.notNow")}
        </button>
      </div>
    </div>
  );
}
