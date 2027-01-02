import { CircleNotchIcon } from "@phosphor-icons/react";
import {
  ArrowSquareOutIcon,
  CheckCircleIcon,
  CopyIcon,
  ShieldCheckIcon,
  WarningCircleIcon,
} from "../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { PlanLogin, PlanLoginProvider } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useRefreshAi } from "../../lib/queries.ts";

const planLoginKey = ["plan-logins"] as const;
const activeStatuses = new Set<PlanLogin["status"]>(["starting", "waiting", "checking"]);

export function usePlanLogins() {
  return useQuery({
    queryKey: planLoginKey,
    queryFn: async () => (await api.planLogins()).logins,
    refetchInterval: (query) =>
      (query.state.data ?? []).some((login) => activeStatuses.has(login.status)) ? 1000 : false,
  });
}

function useUpdateLogin() {
  const client = useQueryClient();
  return (login: PlanLogin) =>
    client.setQueryData<PlanLogin[]>(planLoginKey, (current) =>
      (current ?? []).some((item) => item.provider === login.provider)
        ? (current ?? []).map((item) => (item.provider === login.provider ? login : item))
        : [...(current ?? []), login],
    );
}

export function useStartPlanLogin() {
  const update = useUpdateLogin();
  return useMutation({
    mutationFn: (provider: PlanLoginProvider) => api.startPlanLogin(provider),
    onSuccess: (result) => update(result.login),
  });
}

function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  return [
    copied,
    (text) => {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
    },
  ];
}

export function PlanSignIn({ login, name, app }: { login: PlanLogin; name: string; app: string }) {
  const { t } = useI18n();
  const refresh = useRefreshAi();
  const update = useUpdateLogin();
  const start = useStartPlanLogin();
  const [code, setCode] = useState("");
  const [linkCopied, copyLink] = useCopied();
  const [codeCopied, copyCode] = useCopied();
  const submit = useMutation({
    mutationFn: () => api.submitPlanLoginCode(login.provider, code.trim()),
    onSuccess: (result) => {
      setCode("");
      update(result.login);
    },
  });
  const cancel = useMutation({
    mutationFn: () => api.cancelPlanLogin(login.provider),
    onSuccess: (result) => update(result.login),
  });

  const refreshed = useRef(false);
  useEffect(() => {
    if (login.status !== "done") {
      refreshed.current = false;
      return;
    }
    if (refreshed.current) return;
    refreshed.current = true;
    refresh();
  }, [login.status, refresh]);

  const cancelButton = (
    <button className="btn sm g" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
      {t("common.cancel")}
    </button>
  );

  return (
    <div
      className="li"
      style={{ flexDirection: "column", alignItems: "stretch", gap: 12, background: "var(--side)" }}
      aria-live="polite"
    >
      {login.status === "starting" || login.status === "checking" ? (
        <div className="row" style={{ gap: 8 }}>
          <CircleNotchIcon size={16} className="spin" />
          <span className="sub2">
            {login.status === "starting" ? t("connect.signIn.starting") : t("connect.signIn.checking")}
          </span>
          <span className="sp" />
          {cancelButton}
        </div>
      ) : null}

      {login.status === "waiting" ? (
        <>
          <div className="sub2">{t("connect.signIn.openLink", { name })}</div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <a className="btn sm p" href={login.url} target="_blank" rel="noopener noreferrer">
              <ArrowSquareOutIcon size={14} />
              {t("connect.signIn.open")}
            </a>
            <button className="btn sm" onClick={() => copyLink(login.url)}>
              <CopyIcon size={14} />
              {linkCopied ? t("common.copied") : t("connect.signIn.copyLink")}
            </button>
            <span className="sp" />
            {cancelButton}
          </div>
          {login.code ? (
            <div>
              <div className="sub2">{t("connect.signIn.enterCode")}</div>
              <div className="row" style={{ gap: 8, marginTop: 6 }}>
                <span className="mono" style={{ fontSize: 22, fontWeight: 600, letterSpacing: ".08em" }}>
                  {login.code}
                </span>
                <button className="ib" aria-label={t("common.copy")} onClick={() => copyCode(login.code ?? "")}>
                  {codeCopied ? <CheckCircleIcon size={16} className="accent" /> : <CopyIcon size={16} />}
                </button>
              </div>
            </div>
          ) : null}
          {login.needsCode ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (code.trim()) submit.mutate();
              }}
            >
              <label className="lbl" htmlFor={`plan-code-${login.provider}`}>
                {t("connect.signIn.pasteCode")}
              </label>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <div className="field mono" style={{ flex: 1, minWidth: 180 }}>
                  <input
                    id={`plan-code-${login.provider}`}
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={t("connect.signIn.codeLabel")}
                    placeholder={t("connect.signIn.codeLabel")}
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                  />
                </div>
                <button className="btn" type="submit" disabled={!code.trim() || submit.isPending}>
                  {submit.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
                  {t("connect.signIn.finish")}
                </button>
              </div>
            </form>
          ) : null}
          <div className="help">
            <ShieldCheckIcon size={14} />
            {t("connect.signIn.private")}
          </div>
        </>
      ) : null}

      {login.status === "done" ? (
        <div className="help">
          <CheckCircleIcon size={14} className="accent" />
          {login.account ? t("connect.detected", { account: login.account }) : t("connect.detectedNoAccount")}
        </div>
      ) : null}

      {login.status === "failed" ? (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <div className="help err" role="alert" style={{ marginTop: 0, flex: 1, minWidth: 200 }}>
            <WarningCircleIcon size={14} />
            {t(`connect.signIn.failed.${login.reason}` as MessageKey, { app })}
          </div>
          <button className="btn sm g" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            {t("common.close")}
          </button>
          <button className="btn sm" disabled={start.isPending} onClick={() => start.mutate(login.provider)}>
            {start.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("common.retry")}
          </button>
        </div>
      ) : null}

      {submit.isError || cancel.isError || start.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("connectError.unknown")}
        </div>
      ) : null}
    </div>
  );
}
