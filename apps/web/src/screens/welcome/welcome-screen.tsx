import { ArrowRightIcon, CircleIcon, CircleNotchIcon } from "@phosphor-icons/react";
import {
  ArrowSquareOutIcon,
  BuildingsIcon,
  CheckCircleIcon,
  ExportIcon,
  LaptopIcon,
  LockSimpleIcon,
  WarningCircleIcon,
} from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import type { CompanyAccount } from "@polen/shared";
import { ProviderLogo } from "../../components/brand.tsx";
import { RastroSeal } from "../../components/rastro.tsx";
import { ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { companyKeys } from "../company/api.ts";
import { companyAccountApi, companyAccountKey, exampleServerHost, useCompanyAccount } from "./account.ts";
import { linkHasEnded } from "./link-expiry.ts";
import { serverAddress } from "./server-address.ts";
import "../connect/connect.css";
import "./welcome.css";

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function Intro() {
  const { t } = useI18n();
  return (
    <div className="connect-intro">
      <div className="brand">
        <RastroSeal />
        <span>{t("app.name")}</span>
      </div>
      <h1 className="welcome-headline">{t("welcome.headline")}</h1>
      <p className="sub2 connect-subtitle">{t("welcome.subtitle")}</p>
      <div className="welcome-logos" aria-hidden="true">
        <ProviderLogo provider="claude_code" size={18} />
        <ProviderLogo provider="openai" size={18} />
        <ProviderLogo provider="google" size={18} />
        <ProviderLogo provider="mistral" size={18} />
        <ProviderLogo provider="openrouter" size={18} />
        <ProviderLogo provider="lmstudio" size={18} />
      </div>
      <div className="sub2 connect-promises">
        <div className="row" style={{ gap: 10 }}>
          <LockSimpleIcon size={16} />
          {t("welcome.promiseLocal")}
        </div>
        <div className="row" style={{ gap: 10 }}>
          <ExportIcon size={16} />
          {t("connect.promiseExport")}
        </div>
      </div>
    </div>
  );
}

function useSignIn() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (server: string | undefined) => companyAccountApi.signIn(server),
    onSuccess: (account) => {
      client.setQueryData(companyAccountKey, account);
      if (account.linking) window.open(account.linking.url, "_blank", "noopener");
    },
  });
}

function Choice({ account, expired }: { account: CompanyAccount; expired: boolean }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const signIn = useSignIn();
  const [address, setAddress] = useState(account.server ?? "");
  const needsAddress = account.defaultServer === null;
  const server = needsAddress ? serverAddress(address) : undefined;
  const failed = account.status === "failed";
  const removed = account.status === "removed";
  const ready = !needsAddress || server !== null;

  return (
    <div className="welcome-body">
      <h2 className="h1 welcome-title">{t("welcome.title")}</h2>
      <p className="sub2 welcome-lead">{t("welcome.lead")}</p>
      {removed ? (
        <div className="notice error welcome-notice" role="alert">
          <WarningCircleIcon size={18} />
          <div>
            <div className="nt">{t("welcome.removedTitle")}</div>
            <div className="nx">{t("welcome.removedHelp")}</div>
          </div>
        </div>
      ) : failed || expired ? (
        <div className="notice error welcome-notice" role="alert">
          <WarningCircleIcon size={18} />
          <div>
            <div className="nt">{t(failed ? "welcome.failedTitle" : "welcome.expiredTitle")}</div>
            <div className="nx">{t(failed ? "welcome.failedHelp" : "welcome.expiredHelp")}</div>
          </div>
        </div>
      ) : null}
      <section className="card welcome-company" aria-labelledby="welcome-company-title">
        <div className="welcome-option-head">
          <span className="welcome-icon accent">
            <BuildingsIcon size={20} />
          </span>
          <div>
            <h3 className="h2" id="welcome-company-title">
              {t("welcome.companyTitle")}
            </h3>
            <p className="sub2">{t("welcome.companyHelp")}</p>
          </div>
        </div>
        {needsAddress ? (
          <label className="welcome-address">
            <span className="lbl">{t("welcome.address")}</span>
            <input
              className="field"
              value={address}
              inputMode="url"
              autoComplete="url"
              placeholder={exampleServerHost}
              onChange={(event) => {
                setAddress(event.target.value);
                signIn.reset();
              }}
            />
          </label>
        ) : null}
        <button
          className="btn welcome-google"
          disabled={!ready || signIn.isPending}
          onClick={() => signIn.mutate(server ?? undefined)}
        >
          {signIn.isPending ? <CircleNotchIcon size={16} className="spin" /> : <GoogleMark />}
          {t("welcome.google")}
        </button>
        {signIn.isError ? (
          <p className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t("welcome.signInFailed")}
          </p>
        ) : (
          <p className="faint welcome-note welcome-center">{t("welcome.browserNote")}</p>
        )}
      </section>
      <section className="card welcome-local" aria-labelledby="welcome-local-title">
        <span className="welcome-icon muted">
          <LaptopIcon size={20} />
        </span>
        <div className="welcome-grow">
          <h3 className="h2 welcome-local-title" id="welcome-local-title">
            {t("welcome.localTitle")}
          </h3>
          <p className="sub2">{t("welcome.localHelp")}</p>
        </div>
        <button className="btn" onClick={() => navigate("/connect")}>
          {t("common.continue")}
          <ArrowRightIcon size={14} />
        </button>
      </section>
      <p className="faint welcome-note">{t("welcome.later")}</p>
    </div>
  );
}

function Waiting({ account }: { account: CompanyAccount }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const cancel = useMutation({
    mutationFn: companyAccountApi.cancel,
    onSuccess: (next) => client.setQueryData(companyAccountKey, next),
  });
  const link = account.linking;
  return (
    <div className="welcome-body" role="status">
      <span className="welcome-icon welcome-icon-big" aria-hidden="true">
        <GoogleMark />
      </span>
      <h2 className="h1 welcome-title">{t("welcome.waitingTitle")}</h2>
      <p className="sub2 welcome-lead">{t("welcome.waitingHelp")}</p>
      <ol className="card welcome-steps">
        <li>
          <CheckCircleIcon size={18} weight="fill" className="accent" />
          {t("welcome.stepBrowser")}
        </li>
        <li>
          <CircleNotchIcon size={18} className="spin accent" />
          {t("welcome.stepGoogle")}
        </li>
        <li className="faint">
          <CircleIcon size={18} />
          {t("welcome.stepCompany")}
        </li>
      </ol>
      {link ? (
        <p className="sub2 welcome-code">
          {t("welcome.code")} <b>{link.code}</b>
        </p>
      ) : null}
      <div className="row welcome-actions">
        {link ? (
          <button className="btn" onClick={() => window.open(link.url, "_blank", "noopener")}>
            <ArrowSquareOutIcon size={15} />
            {t("welcome.reopen")}
          </button>
        ) : null}
        <button className="btn g" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
          {t("common.cancel")}
        </button>
      </div>
      {link ? (
        <p className="faint welcome-note">
          {t("welcome.linkLasts", {
            time: new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(
              new Date(link.expiresAt),
            ),
          })}
        </p>
      ) : null}
    </div>
  );
}

export function WelcomeScreen() {
  const client = useQueryClient();
  const account = useCompanyAccount(true);
  const status = account.data?.status;
  const expiresAt = account.data?.linking?.expiresAt ?? null;
  const pendingLink = useRef<string | null>(null);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (status === "linked") void client.invalidateQueries({ queryKey: companyKeys.all });
  }, [status, client]);

  useEffect(() => {
    if (status === "linking") {
      pendingLink.current = expiresAt;
      setExpired(false);
      return;
    }
    if (pendingLink.current === null) return;
    setExpired(status === "none" && linkHasEnded(pendingLink.current, Date.now()));
    pendingLink.current = null;
  }, [status, expiresAt]);

  return (
    <div className="connect">
      <Intro />
      <div className="connect-body welcome-main">
        {account.isLoading ? (
          <Loading />
        ) : account.error || !account.data ? (
          <ErrorState error={account.error} onRetry={() => void account.refetch()} />
        ) : account.data.status === "linked" ? (
          <Navigate to="/connect" replace />
        ) : account.data.status === "linking" ? (
          <Waiting account={account.data} />
        ) : (
          <Choice account={account.data} expired={expired} />
        )}
      </div>
    </div>
  );
}
