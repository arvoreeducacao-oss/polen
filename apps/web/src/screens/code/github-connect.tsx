import { CircleNotchIcon, GithubLogoIcon } from "@phosphor-icons/react";
import { ArrowSquareOutIcon, CopyIcon } from "../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { GitHubDevice, GitHubStatus } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { codeApi, codeKeys } from "./api.ts";

export function useGitHubStatus(enabled: boolean) {
  return useQuery({
    queryKey: codeKeys.github,
    queryFn: codeApi.github,
    enabled,
    refetchInterval: (query) => (query.state.data?.waiting ? 2000 : false),
  });
}

export function GitHubAccountLine({ status }: { status: GitHubStatus }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!status.connected || !status.login) return null;
  return (
    <>
      <span className="faint">{t("code.github.asLogin", { login: status.login })}</span>
      <button
        type="button"
        className="btn g sm"
        title={t("code.github.disconnectHelp")}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void codeApi
            .githubSignOut()
            .then(() => client.invalidateQueries({ queryKey: codeKeys.github }))
            .finally(() => setBusy(false));
        }}
      >
        {t("code.github.disconnect")}
      </button>
    </>
  );
}

export function GitHubConnect({ status }: { status: GitHubStatus }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [device, setDevice] = useState<GitHubDevice | null>(null);
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!status.available) {
    return (
      <div className="notice code-github" role="status">
        <GithubLogoIcon size={18} />
        <div className="nx">{t("code.github.unavailable")}</div>
      </div>
    );
  }

  const start = async () => {
    setStarting(true);
    setFailed(false);
    setCopied(false);
    try {
      const next = await codeApi.githubDevice();
      await client.invalidateQueries({ queryKey: codeKeys.github });
      setDevice(next);
    } catch {
      setFailed(true);
    } finally {
      setStarting(false);
    }
  };

  const expired = device !== null && !status.waiting;

  return (
    <div className="card code-github" data-el="github-connect">
      <div className="row code-card-title">
        <GithubLogoIcon size={18} />
        {t("code.github.title")}
      </div>
      <p className="sub2 code-github-help">{t("code.github.help")}</p>
      {device && !expired ? (
        <>
          <div className="faint code-github-label">{t("code.github.enterCode")}</div>
          <div className="row code-github-code">
            <span className="mono" data-el="github-code">
              {device.userCode}
            </span>
            <button
              type="button"
              className="btn g sm"
              onClick={() => {
                void navigator.clipboard
                  .writeText(device.userCode)
                  .then(() => setCopied(true))
                  .catch(() => setCopied(false));
              }}
            >
              <CopyIcon size={14} />
              {copied ? t("common.copied") : t("common.copy")}
            </button>
          </div>
          <div className="row code-github-actions">
            <a className="btn p sm" href={device.verificationUri} target="_blank" rel="noopener noreferrer">
              <ArrowSquareOutIcon size={16} />
              {t("code.github.open")}
            </a>
            <span className="faint row code-github-waiting" role="status">
              <CircleNotchIcon size={14} className="spin" />
              {t("code.github.waiting")}
            </span>
          </div>
        </>
      ) : (
        <>
          {expired ? <p className="help err">{t("code.github.expired")}</p> : null}
          <button type="button" className="btn p sm" disabled={starting} onClick={() => void start()}>
            {starting ? <CircleNotchIcon size={16} className="spin" /> : <GithubLogoIcon size={16} />}
            {expired ? t("code.github.newCode") : t("code.github.connect")}
          </button>
        </>
      )}
      {failed ? (
        <p className="help err" role="alert">
          {t("code.github.failed")}
        </p>
      ) : null}
    </div>
  );
}
