import { HandIcon, InfoIcon, PlugIcon, UserCircleIcon } from "../../components/icons.tsx";
import { useEffect, useId, useRef, useState } from "react";
import type { AppConnectorTarget, AppGrantState, AppPermission, Approval, InstalledApp } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import type { AppApprovalDecision } from "./api.ts";
import { PermissionIcon, permissionAsk, permissionHelp } from "./app-parts.tsx";

function useFocusFirst<T extends HTMLElement>(key: string) {
  const target = useRef<T>(null);
  useEffect(() => {
    target.current?.focus();
  }, [key]);
  return target;
}

function useDecision<D extends string>(onDecide: (decision: D) => Promise<void>) {
  const [sending, setSending] = useState<D | null>(null);
  const [failed, setFailed] = useState(false);
  const decide = async (decision: D) => {
    setSending(decision);
    setFailed(false);
    try {
      await onDecide(decision);
    } catch {
      setFailed(true);
    } finally {
      setSending(null);
    }
  };
  return { sending, failed, decide };
}

export function PermissionSheet({
  app,
  permission,
  step,
  onDecide,
}: {
  app: InstalledApp;
  permission: AppPermission;
  step: { current: number; total: number };
  onDecide: (state: AppGrantState) => Promise<void>;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const { sending, failed, decide } = useDecision(onDecide);
  const deny = useFocusFirst<HTMLButtonElement>(permission);

  return (
    <div className="app-sheet-scrim">
      <div
        className="app-sheet"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-help`}
        data-el="permission-ask"
      >
        <div className="app-sheet-head">
          <span className="app-sheet-icon" aria-hidden="true">
            <PermissionIcon permission={permission} size={20} />
          </span>
          <div className="app-sheet-text">
            <h2 className="app-sheet-title" id={titleId}>
              {permissionAsk(permission, app.name, t)}
            </h2>
            <p className="app-sheet-help" id={`${titleId}-help`}>
              {permissionHelp(permission, t)}. {t("apps.ask.perVersion")}
            </p>
          </div>
        </div>
        <div className="app-sheet-by" data-el="who-made">
          <UserCircleIcon size={15} aria-hidden="true" />
          {t("apps.ask.from", { version: app.version })}
        </div>
        {failed ? (
          <p className="help err" role="alert">
            {t("apps.ask.failed")}
          </p>
        ) : null}
        <div className="app-sheet-actions">
          {step.total > 1 ? <span className="app-sheet-step num">{t("apps.ask.step", step)}</span> : null}
          <span className="sp" />
          <button
            ref={deny}
            type="button"
            className="btn"
            disabled={sending !== null}
            onClick={() => void decide("denied")}
            data-el="deny"
          >
            {t("apps.ask.deny")}
          </button>
          <button
            type="button"
            className="btn p"
            disabled={sending !== null}
            onClick={() => void decide("allowed")}
            data-el="allow"
          >
            {t("apps.ask.allow")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ApprovalSheet({
  app,
  approval,
  connector,
  onDecide,
}: {
  app: InstalledApp;
  approval: Approval;
  connector: AppConnectorTarget;
  onDecide: (decision: AppApprovalDecision) => Promise<void>;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const { sending, failed, decide } = useDecision(onDecide);
  const refuse = useFocusFirst<HTMLButtonElement>(approval.id);
  const offersAlways = approval.alwaysAllowed === true;

  return (
    <div className="app-sheet-scrim">
      <div
        className="app-sheet app-sheet-approval"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-help`}
        data-el="approval"
      >
        <div className="app-sheet-head">
          <span className="app-sheet-icon warn" aria-hidden="true">
            <HandIcon size={20} />
          </span>
          <div className="app-sheet-text">
            <h2 className="app-sheet-title" id={titleId}>
              {t("apps.approval.title", { app: app.name })}
            </h2>
            <p className="app-sheet-help" id={`${titleId}-help`}>
              {t("apps.approval.help")}
            </p>
          </div>
        </div>
        <div className="app-sheet-what" data-el="approval-detail">
          <div className="app-sheet-what-head">
            <PlugIcon size={14} aria-hidden="true" />
            {connector.connectorName} · {connector.label}
          </div>
          {approval.detail ? <div className="app-sheet-what-body">{approval.detail}</div> : null}
        </div>
        {failed ? (
          <p className="help err" role="alert">
            {t("apps.approval.failed")}
          </p>
        ) : null}
        <div className="app-sheet-actions">
          <button
            ref={refuse}
            type="button"
            className="btn"
            disabled={sending !== null}
            onClick={() => void decide("deny")}
            data-el="refuse"
          >
            {t("apps.approval.refuse")}
          </button>
          <span className="sp" />
          {offersAlways ? (
            <button
              type="button"
              className="btn"
              disabled={sending !== null}
              onClick={() => void decide("allow_always")}
              data-el="always"
            >
              {t("apps.approval.always")}
            </button>
          ) : null}
          <button
            type="button"
            className="btn p"
            disabled={sending !== null}
            onClick={() => void decide("allow_once")}
            data-el="allow-once"
          >
            {t("apps.approval.once")}
          </button>
        </div>
        {offersAlways ? (
          <p className="app-sheet-note" data-el="always-note">
            <InfoIcon size={14} aria-hidden="true" />
            <span>{t("apps.approval.alwaysNote")}</span>
          </p>
        ) : null}
      </div>
    </div>
  );
}
