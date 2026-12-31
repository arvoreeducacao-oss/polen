import { ArrowSquareOutIcon, KeyIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { secretPageUrl, type Approval, type ApprovalDecision } from "@polen/shared";
import { api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { vaultApi, vaultKey } from "../screens/personalize/vault/api.ts";
import { SecretField } from "../screens/personalize/vault/secret-field.tsx";

type Busy = "save" | "decline" | null;

export function SecretPromptCard({
  approval,
  onDecided,
  send,
}: {
  approval: Approval;
  onDecided?: (decision: ApprovalDecision) => void;
  send?: (decision: ApprovalDecision) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const fieldId = useId();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [failed, setFailed] = useState(false);
  const secret = approval.secret;
  if (!secret) return null;
  const relayed = Boolean(send);
  const pageUrl = secretPageUrl(secret.url);

  const save = async () => {
    if (relayed || !value || busy) return;
    setBusy("save");
    setFailed(false);
    try {
      await vaultApi.answer(approval.id, value);
      setValue("");
      void client.invalidateQueries({ queryKey: vaultKey });
      onDecided?.("allow_once");
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };

  const decline = async () => {
    setBusy("decline");
    setFailed(false);
    try {
      await (send ? send("deny") : api.decideApproval(approval.id, "deny"));
      setValue("");
      onDecided?.("deny");
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="card approval-card secret-card"
      role="alertdialog"
      aria-labelledby={`${approval.id}-title`}
      aria-describedby={`${approval.id}-note`}
      data-el="secret-card"
    >
      <div className="approval-card-body">
        <div className="approval-card-head">
          <span className="approval-card-icon secret-card-tile" aria-hidden="true">
            <KeyIcon size={19} weight="fill" />
          </span>
          <div className="approval-card-text">
            <div className="approval-card-title" id={`${approval.id}-title`} data-el="secret-title">
              {secret.label}
            </div>
            {secret.reason ? (
              <div className="approval-card-what" data-el="secret-why">
                {secret.reason}
              </div>
            ) : null}
          </div>
        </div>
        {secret.refused ? (
          <p className="secret-card-refused" role="status">
            <WarningCircleIcon size={15} aria-hidden="true" />
            {t("vault.ask.refused")}
          </p>
        ) : null}
        {relayed ? null : (
          <div className="secret-card-field">
            <SecretField
              id={fieldId}
              value={value}
              onChange={setValue}
              onSubmit={() => void save()}
              placeholder={t("vault.ask.placeholder")}
              label={secret.label}
              disabled={busy !== null}
            />
            {pageUrl ? (
              <a className="btn" href={pageUrl} target="_blank" rel="noopener noreferrer" data-el="secret-open-site">
                <ArrowSquareOutIcon size={16} aria-hidden="true" />
                {t("vault.ask.create")}
              </a>
            ) : null}
          </div>
        )}
        <div className="faint approval-card-note" id={`${approval.id}-note`} data-el="secret-note">
          {relayed ? (
            t("vault.ask.onComputer")
          ) : (
            <>
              {t("vault.ask.note")} <code className="secret-name">{secret.name}</code>.
            </>
          )}
        </div>
        {failed ? (
          <p className="help err" role="alert">
            {t("vault.saveFailed")}
          </p>
        ) : null}
      </div>
      <div className="row approval-card-actions secret-card-actions">
        <button
          type="button"
          className="btn sm"
          disabled={busy !== null}
          onClick={() => void decline()}
          data-el="secret-decline"
        >
          {t("vault.ask.notNow")}
        </button>
        <span className="sp" />
        {relayed ? null : (
          <button
            type="button"
            className="btn p sm"
            disabled={busy !== null || value.length === 0}
            onClick={() => void save()}
            data-el="secret-save"
          >
            {busy === "save" ? t("vault.ask.saving") : t("vault.ask.save")}
          </button>
        )}
      </div>
    </div>
  );
}
