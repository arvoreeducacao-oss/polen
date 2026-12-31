import {
  ArrowRightIcon,
  BuildingsIcon,
  CheckCircleIcon,
  CheckIcon,
  CircleNotchIcon,
  ExportIcon,
  EyeSlashIcon,
  HardDrivesIcon,
  LaptopIcon,
  LinkSimpleIcon,
  LockSimpleIcon,
  TrashIcon,
  UserCircleIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  PlanLoginProvider,
  providers,
  type Connection,
  type DetectedPlan,
  type MyCompany,
  type PlanLogin,
  type ProviderId,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../components/brand.tsx";
import { RastroSeal } from "../../components/rastro.tsx";
import { ApiError, api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useNewChatPath } from "../../phone/new-chat.ts";
import { keys, useConnections, usePlans, useRefreshAi } from "../../lib/queries.ts";
import { formatMoney } from "../company/format.ts";
import { useCompanyMe } from "../company/queries.ts";
import { companyAiSetupPath, setsUpCompanyAi, setUpAiLater } from "./no-ai.tsx";
import { PlanSignIn, usePlanLogins, useStartPlanLogin } from "./plan-sign-in.tsx";
import "./connect.css";
import "../welcome/welcome.css";
import { SelectMenu } from "../../components/select-menu.tsx";

const keyProviders: ProviderId[] = ["anthropic", "openai", "google", "openrouter", "vercel", "mistral", "custom"];
const localProviders: ProviderId[] = ["ollama", "lmstudio"];
const planNames: Partial<Record<ProviderId, { name: string; app: string; command: string }>> = {
  claude_code: { name: "Claude", app: "Claude Code", command: "claude" },
  codex: { name: "ChatGPT", app: "Codex", command: "codex login" },
  gemini_cli: { name: "Gemini", app: "Gemini CLI", command: "gemini" },
};

function PlanRow({
  plan,
  connection,
  login,
}: {
  plan: DetectedPlan;
  connection: Connection | undefined;
  login: PlanLogin | undefined;
}) {
  const { t } = useI18n();
  const refresh = useRefreshAi();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const start = useStartPlanLogin();
  const names = planNames[plan.provider];
  const use = useMutation({ mutationFn: () => api.createConnection({ provider: plan.provider }), onSuccess: refresh });
  const loginProvider = PlanLoginProvider.safeParse(plan.provider);
  if (!names) return null;
  const local = me.data?.mode !== "server";
  const signingIn = Boolean(login && login.status !== "idle" && !(login.status === "done" && plan.signedIn));
  const canSignIn = loginProvider.success && plan.installed && !plan.signedIn && !signingIn;
  const connected = connection && connection.status !== "error";
  const description = !plan.installed
    ? `${names.app} · ${t("connect.notInstalled")}`
    : !plan.signedIn
      ? `${names.app} · ${t("connect.signedOut")}`
      : `${names.app} · ${plan.account ? t("connect.detected", { account: plan.account }) : t("connect.detectedNoAccount")}`;
  return (
    <>
      <div className="li" style={{ flexWrap: "wrap" }}>
        <ProviderLogo provider={plan.provider} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="tt">{names.name}</div>
          <div className="dd">{description}</div>
          {local && plan.installed && !plan.signedIn && !signingIn ? (
            <div className="dd faint">{t("connect.signInHint", { command: names.command })}</div>
          ) : null}
        </div>
        {connected ? (
          <span className="chip s">
            <CheckCircleIcon size={14} weight="fill" />
            {t("connect.inUse")}
          </span>
        ) : plan.signedIn ? (
          <button className="btn sm" disabled={use.isPending} onClick={() => use.mutate()}>
            {use.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("connect.use")}
          </button>
        ) : (
          <div className="row" style={{ gap: 6 }}>
            {(local && !signingIn) || !plan.installed ? (
              <button className="btn sm g" onClick={refresh}>
                {t("connect.checkAgain")}
              </button>
            ) : null}
            {canSignIn && loginProvider.success ? (
              <button className="btn sm" disabled={start.isPending} onClick={() => start.mutate(loginProvider.data)}>
                {start.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
                {t("connect.signIn")}
              </button>
            ) : null}
          </div>
        )}
      </div>
      {signingIn && login ? <PlanSignIn login={login} name={names.name} app={names.app} /> : null}
    </>
  );
}

function KeyForm({ initial }: { initial: ProviderId }) {
  const { t } = useI18n();
  const refresh = useRefreshAi();
  const [provider, setProvider] = useState<ProviderId>(initial);
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [result, setResult] = useState<Connection | null>(null);
  const info = providers[provider];
  const create = useMutation({
    mutationFn: () =>
      api.createConnection({
        provider,
        ...(apiKey ? { apiKey } : {}),
        ...(info.needsBaseUrl || baseUrl ? { baseUrl: baseUrl || info.defaultBaseUrl } : {}),
      }),
    onSuccess: (data) => {
      setResult(data.connection);
      if (data.connection.status !== "error") {
        setApiKey("");
        setBaseUrl("");
      }
      refresh();
    },
  });
  const failed = result?.status === "error";
  const errorKey = failed ? (`connectError.${result.errorCode ?? "unknown"}` as MessageKey) : null;
  const requestError = create.error instanceof ApiError ? create.error.code : null;

  return (
    <div className="card" style={{ padding: 16 }}>
      <label className="lbl" htmlFor="api-key">
        {info.name} · {t("connect.apiKey")}
      </label>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <SelectMenu
          value={provider}
          label={t("connect.provider")}
          style={{ width: 170 }}
          groups={[
            {
              options: keyProviders.map((id) => ({
                value: id,
                label: providers[id].name,
                icon: <ProviderLogo provider={id} />,
              })),
            },
          ]}
          onChange={(next) => {
            setProvider(next);
            setResult(null);
          }}
        />
        {info.needsBaseUrl ? (
          <div className="field mono" style={{ flex: 1, minWidth: 200 }}>
            <LinkSimpleIcon size={14} className="faint" />
            <input
              placeholder="https://…/v1"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              aria-label={t("connect.baseUrl")}
            />
          </div>
        ) : null}
        <div className={`field mono${failed ? " err" : ""}`} style={{ flex: 1, minWidth: 200 }}>
          <input
            id="api-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={info.needsKey ? "sk-…" : t("connect.apiKey")}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
          />
        </div>
        <button
          className="btn"
          disabled={create.isPending || (info.needsKey && !apiKey) || (info.needsBaseUrl && !baseUrl)}
          onClick={() => create.mutate()}
        >
          {create.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {create.isPending ? t("connect.checking") : t("connect.check")}
        </button>
      </div>
      {errorKey ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t(errorKey)}
        </div>
      ) : requestError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("connectError.unknown")}
        </div>
      ) : result ? (
        <div className="help">
          <CheckCircleIcon size={14} className="accent" />
          {result.label} · {t("connect.keyStored")}
        </div>
      ) : (
        <div className="help">{t("connect.keyStored")}</div>
      )}
      <div className="row" style={{ gap: 6, marginTop: 14, flexWrap: "wrap" }}>
        <span className="faint" style={{ fontSize: 12.5, marginRight: 4 }}>
          {t("connect.add")}
        </span>
        {keyProviders.map((id) => (
          <button
            key={id}
            className={`chip${id === provider ? " on" : ""}`}
            onClick={() => {
              setProvider(id);
              setResult(null);
            }}
          >
            {id === "custom" ? <LinkSimpleIcon size={14} /> : <ProviderLogo provider={id} size={16} />}
            {id === "custom" ? t("connect.anyCompatible") : providers[id].name}
          </button>
        ))}
      </div>
    </div>
  );
}

function LocalRow({ provider, connection }: { provider: ProviderId; connection: Connection | undefined }) {
  const { t } = useI18n();
  const refresh = useRefreshAi();
  const add = useMutation({ mutationFn: () => api.createConnection({ provider }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api.removeConnection(id), onSuccess: refresh });
  const info = providers[provider];
  const on = Boolean(connection && connection.status !== "error");
  return (
    <div className="li">
      <ProviderLogo provider={provider} />
      <div>
        <div className="tt">{info.name}</div>
        <div className="dd">
          {connection?.status === "error"
            ? t(`connectError.${connection.errorCode ?? "unknown"}` as MessageKey)
            : t("connect.localHelp")}
        </div>
      </div>
      <span className="sp" />
      {connection ? (
        <button className="ib" aria-label={t("common.remove")} onClick={() => remove.mutate(connection.id)}>
          <TrashIcon size={16} />
        </button>
      ) : null}
      <button
        className="tog"
        role="switch"
        aria-checked={on}
        aria-label={info.name}
        disabled={add.isPending}
        onClick={() => (connection ? remove.mutate(connection.id) : add.mutate())}
      />
    </div>
  );
}

function CompanyConnections({ company }: { company: MyCompany }) {
  const { t, locale } = useI18n();
  const name = company.company.name;
  return (
    <>
      <div className="row" style={{ gap: 8 }}>
        <h2 className="h2">{t("connect.fromCompany", { company: name })}</h2>
        <span className="tag ok">
          <CheckIcon size={12} />
          {t("connect.companyReady")}
        </span>
      </div>
      <p className="sub2" style={{ margin: "2px 0 12px" }}>
        {company.limit.limitMicros !== null
          ? t("connect.companyLimit", { amount: formatMoney(company.limit.limitMicros, locale) })
          : t("connect.companyPaid")}
      </p>
      <div className="card list" style={{ marginBottom: 18 }}>
        {company.connections.map((connection) => (
          <div key={connection.id} className="li">
            {connection.provider === "custom" ? (
              <LinkSimpleIcon size={18} />
            ) : (
              <ProviderLogo provider={connection.provider} />
            )}
            <div>
              <div className="tt">{connection.label}</div>
              <div className="dd" style={{ marginTop: 0 }}>
                {connection.models.map((model) => model.label).join(", ")}
              </div>
            </div>
            <span className="sp" />
            <span className="tag connect-company-tag">
              <BuildingsIcon size={12} />
              {name}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

export function ConnectScreen() {
  const { t, plural } = useI18n();
  const navigate = useNavigate();
  const newChat = useNewChatPath();
  const connections = useConnections();
  const plans = usePlans();
  const logins = usePlanLogins();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const companyMe = useCompanyMe();
  const company = companyMe.data ?? null;
  const companyName = company?.company.name ?? "";
  const companyAi = company && company.connections.length > 0 ? company : null;
  const ownKeys = company ? company.policies.bring.ownApiKeys : true;
  const localModels = company ? company.policies.bring.localModels : true;
  const withoutAccount = !company && me.data !== undefined && me.data.mode !== "server";
  const list = connections.data ?? [];
  const ready =
    list.filter((connection) => connection.status !== "error").length + (companyAi?.connections.length ?? 0);
  const keyConnections = list.filter((connection) => connection.kind === "api_key");
  const firstName = company?.person.name?.split(/\s+/)[0] ?? "";

  return (
    <div className="connect">
      <div className="connect-intro">
        <div className="brand">
          <RastroSeal />
          <span>{t("app.name")}</span>
        </div>
        <h1>{companyAi ? t("connect.companyHeadline", { name: firstName }) : t("connect.headline")}</h1>
        <p className="sub2 connect-subtitle">
          {companyAi ? t("connect.companySubtitle", { company: companyName }) : t("connect.subtitle")}
        </p>
        {companyAi ? (
          <div className="sub2 connect-promises">
            <div className="row" style={{ gap: 10 }}>
              <EyeSlashIcon size={16} />
              {t("connect.companyPromiseKeys")}
            </div>
            <div className="row" style={{ gap: 10 }}>
              <UserCircleIcon size={16} />
              {t("connect.companyPromisePlan", { company: companyName })}
            </div>
          </div>
        ) : (
          <div className="sub2 connect-promises">
            <div className="row" style={{ gap: 10 }}>
              <LockSimpleIcon size={16} />
              {t("connect.promiseKeys")}
            </div>
            <div className="row" style={{ gap: 10 }}>
              <HardDrivesIcon size={16} />
              {t("connect.promiseChats")}
            </div>
            <div className="row" style={{ gap: 10 }}>
              <ExportIcon size={16} />
              {t("connect.promiseExport")}
            </div>
          </div>
        )}
      </div>
      <div className="connect-body">
        {withoutAccount ? (
          <div className="connect-ribbon">
            <LaptopIcon size={16} className="muted" />
            <span className="sp">{t("connect.withoutAccount")}</span>
            <Link to="/welcome">{t("connect.signInCompany")}</Link>
          </div>
        ) : null}
        {setsUpCompanyAi(company) ? (
          <div className="card connect-company-setup" data-el="company-ai-setup">
            <BuildingsIcon size={22} className="accent" />
            <div className="connect-company-setup-text">
              <div className="tt">{t("connect.companySetupTitle", { company: companyName })}</div>
              <div className="dd">{t("connect.companySetupHelp")}</div>
            </div>
            <Link className="btn p" to={companyAiSetupPath}>
              {t("connect.companySetup")}
              <ArrowRightIcon size={14} />
            </Link>
          </div>
        ) : null}
        {companyAi ? <CompanyConnections company={companyAi} /> : null}
        <div className="row" style={{ gap: 8 }}>
          <h2 className="h2">{companyAi ? t("connect.ownPlans") : t("connect.plans")}</h2>
          {companyAi ? <span className="faint">{t("connect.optional")}</span> : null}
        </div>
        <p className="sub2" style={{ margin: "2px 0 12px" }}>
          {t("connect.plansHelp")}
        </p>
        <div className="card list">
          {plans.isLoading ? (
            <div className="li muted">
              <CircleNotchIcon size={16} className="spin" />
              {t("connect.checking")}
            </div>
          ) : (
            (plans.data ?? []).map((plan) => (
              <PlanRow
                key={plan.provider}
                plan={plan}
                connection={list.find((connection) => connection.provider === plan.provider)}
                login={logins.data?.find((login) => login.provider === plan.provider)}
              />
            ))
          )}
        </div>

        {ownKeys ? (
          <>
            <h2 className="h2" style={{ marginTop: 18 }}>
              {t("connect.keys")}
            </h2>
            <p className="sub2" style={{ margin: "2px 0 12px" }}>
              {t("connect.keysHelp")}
            </p>
            {keyConnections.length > 0 ? (
              <div className="card list" style={{ marginBottom: 10 }}>
                {keyConnections.map((connection) => (
                  <ConnectedKey key={connection.id} connection={connection} />
                ))}
              </div>
            ) : null}
            <KeyForm initial="anthropic" />
          </>
        ) : null}

        {localModels ? (
          <>
            <h2 className="h2" style={{ marginTop: 18 }}>
              {t("connect.local")}
            </h2>
            <div className="card list" style={{ marginTop: 12 }}>
              {localProviders.map((provider) => (
                <LocalRow
                  key={provider}
                  provider={provider}
                  connection={list.find((connection) => connection.provider === provider)}
                />
              ))}
            </div>
          </>
        ) : null}

        {!ownKeys || !localModels ? (
          <p className="sub2 row" style={{ gap: 6, marginTop: 14, fontSize: 12.5 }}>
            <LockSimpleIcon size={14} />
            {!ownKeys
              ? t("connect.ownKeysOff", { company: companyName })
              : t("connect.localOff", { company: companyName })}
          </p>
        ) : null}

        <div className="row" style={{ marginTop: 18 }}>
          <span className="sub2">{plural("connect.ready", ready)}</span>
          <span className="sp" />
          {ready === 0 ? (
            <button
              className="btn g"
              onClick={() => {
                setUpAiLater();
                navigate("/");
              }}
            >
              {t("connect.later")}
            </button>
          ) : null}
          <button className="btn p" disabled={ready === 0} onClick={() => navigate(newChat)}>
            {t("connect.startChatting")}
            <ArrowRightIcon size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

function ConnectedKey({ connection }: { connection: Connection }) {
  const { t } = useI18n();
  const refresh = useRefreshAi();
  const check = useMutation({ mutationFn: () => api.checkConnection(connection.id), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api.removeConnection(connection.id), onSuccess: refresh });
  return (
    <div className="li">
      <ProviderLogo provider={connection.provider} />
      <div>
        <div className="tt">{connection.label}</div>
        <div className={`dd${connection.status === "error" ? " help err" : ""}`} style={{ marginTop: 0 }}>
          {connection.status === "error"
            ? t(`connectError.${connection.errorCode ?? "unknown"}` as MessageKey)
            : t("connect.inUse")}
        </div>
      </div>
      <span className="sp" />
      <button className="btn sm" disabled={check.isPending} onClick={() => check.mutate()}>
        {check.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
        {t("connect.checkAgain")}
      </button>
      <button className="ib" aria-label={t("common.remove")} onClick={() => remove.mutate()}>
        <TrashIcon size={16} />
      </button>
    </div>
  );
}
