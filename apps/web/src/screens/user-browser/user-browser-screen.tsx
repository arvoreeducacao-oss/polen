import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import { keys } from "../../lib/queries.ts";
import type { UserBrowserAlwaysSite, UserBrowserStatus } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SettingRow, SettingSection, SettingSwitch } from "../../components/setting-row.tsx";
import { ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { userBrowserApi, userBrowserKeys } from "./api.ts";
import { LinkedBrowsersCard } from "./linked-browsers.tsx";
import "./user-browser.css";
import { SettingRowsSkeleton } from "../../components/row-skeletons.tsx";

function stateKey(status: UserBrowserStatus): MessageKey {
  if (!status.allowed) return "code.userBrowser.notAllowed";
  if (status.phase === "failed")
    return `code.userBrowser.state.failed.${status.failure ?? "start_failed"}` as MessageKey;
  return `code.userBrowser.state.${status.phase}` as MessageKey;
}

export function browserName(browser: string | null): string {
  if (!browser) return "";
  const match = /^([A-Za-z][\w ]*?)\/(\d+)/.exec(browser);
  return match ? `${match[1]} ${match[2]}` : browser;
}

function stateTone(status: UserBrowserStatus): string {
  if (!status.allowed || status.phase === "off") return "off";
  if (status.phase === "ready") return "ready";
  if (status.phase === "failed") return "failed";
  return "waiting";
}

function ExtensionRow({ status }: { status: UserBrowserStatus }) {
  const { t } = useI18n();
  const open = useMutation({ mutationFn: userBrowserApi.openExtension });
  return (
    <SettingRow
      label={t("code.userBrowser.install")}
      hint={t("code.userBrowser.installHelp")}
      control={
        <button type="button" className="btn p" disabled={open.isPending} onClick={() => open.mutate()}>
          {t("code.userBrowser.install")}
        </button>
      }
    >
      {open.data && !open.data.opened ? (
        <a className="user-browser-store" href={status.extensionUrl} target="_blank" rel="noreferrer">
          {t("code.userBrowser.openStore")}
        </a>
      ) : null}
      {open.isError ? (
        <div className="help err" role="alert">
          {t("code.userBrowser.installFailed")}
        </div>
      ) : null}
    </SettingRow>
  );
}

function SwitchCard() {
  const { t } = useI18n();
  const client = useQueryClient();
  const status = useQuery({
    queryKey: userBrowserKeys.status,
    queryFn: userBrowserApi.status,
    refetchInterval: (query) => {
      const current = query.state.data?.status;
      return current && current.enabled && current.phase !== "ready" ? 3000 : 15_000;
    },
  });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => userBrowserApi.setEnabled(enabled),
    onSuccess: (data) => client.setQueryData(userBrowserKeys.status, data),
  });
  if (status.isLoading) {
    return (
      <SettingSection>
        <SettingRowsSkeleton rows={1} control="switch" />
      </SettingSection>
    );
  }
  if (status.isError || !status.data) {
    return (
      <SettingSection>
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      </SettingSection>
    );
  }
  const current = status.data.status;
  return (
    <SettingSection>
      <SettingRow
        label={t("code.userBrowser.switch")}
        hint={t("code.userBrowser.switchHelp")}
        control={
          <SettingSwitch
            label={t("code.userBrowser.switch")}
            checked={current.allowed && current.enabled}
            disabled={!current.allowed || toggle.isPending}
            onChange={(value) => toggle.mutate(value)}
          />
        }
      >
        <div className={`user-browser-state user-browser-state-${stateTone(current)}`} role="status">
          <span className="user-browser-dot" aria-hidden="true" />
          {t(stateKey(current), { browser: browserName(current.browser) })}
        </div>
        {current.shared && current.phase === "ready" ? (
          <div className="set-hint">{t("code.userBrowser.shared")}</div>
        ) : null}
        {toggle.isError ? (
          <div className="help err" role="alert">
            {t("code.userBrowser.switchFailed")}
          </div>
        ) : null}
      </SettingRow>
      {current.allowed && current.enabled && current.phase === "waiting_for_extension" ? (
        <ExtensionRow status={current} />
      ) : null}
    </SettingSection>
  );
}

function chosenText(entry: UserBrowserAlwaysSite, locale: string, t: ReturnType<typeof useI18n>["t"]): string {
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(entry.at));
  return entry.conversationTitle
    ? t("code.userBrowser.sites.chosenIn", { date, title: entry.conversationTitle })
    : t("code.userBrowser.sites.chosen", { date });
}

function SitesCard() {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const sites = useQuery({ queryKey: userBrowserKeys.sites, queryFn: userBrowserApi.sites });
  const forget = useMutation({
    mutationFn: (site: string | null) => (site ? userBrowserApi.forgetSite(site) : userBrowserApi.forgetAllSites()),
    onSuccess: (data) => client.setQueryData(userBrowserKeys.sites, data),
  });
  const list = sites.data?.sites ?? [];
  return (
    <SettingSection
      title={t("code.userBrowser.sites.title")}
      help={<p>{t("code.userBrowser.sites.help")}</p>}
      actions={
        list.length > 1 ? (
          <button type="button" className="btn g sm" disabled={forget.isPending} onClick={() => forget.mutate(null)}>
            {t("code.userBrowser.sites.removeAll")}
          </button>
        ) : null
      }
    >
      {sites.isLoading ? <SettingRowsSkeleton rows={2} control="button" /> : null}
      {sites.isError ? <ErrorState error={sites.error} onRetry={() => void sites.refetch()} /> : null}
      {sites.isSuccess && list.length === 0 ? (
        <SettingRow label={t("code.userBrowser.sites.title")} hint={t("code.userBrowser.sites.empty")} />
      ) : null}
      {list.map((entry) => (
        <SettingRow
          key={entry.site}
          className="user-browser-site"
          label={entry.site}
          hint={chosenText(entry, locale, t)}
          control={
            <button
              type="button"
              className="btn g sm"
              aria-label={t("code.userBrowser.sites.removeSite", { site: entry.site })}
              disabled={forget.isPending}
              onClick={() => forget.mutate(entry.site)}
            >
              {t("code.userBrowser.sites.remove")}
            </button>
          }
        />
      ))}
      {list.length > 0 ? (
        <div className="set-hint user-browser-sites-note">{t("code.userBrowser.sites.removeNote")}</div>
      ) : null}
      {forget.isError ? (
        <div className="help err" role="alert">
          {t("code.userBrowser.sites.removeFailed")}
        </div>
      ) : null}
    </SettingSection>
  );
}

export function UserBrowserScreen() {
  const { t } = useI18n();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  if (me.data?.mode === "server") {
    return (
      <SettingsPage title={t("code.userBrowser.title")} help={<p>{t("code.userBrowser.web.intro")}</p>}>
        <div className="narrow">
          <LinkedBrowsersCard />
          <SitesCard />
        </div>
      </SettingsPage>
    );
  }
  return (
    <SettingsPage title={t("code.userBrowser.title")} help={<p>{t("code.userBrowser.intro")}</p>}>
      <div className="narrow">
        <SwitchCard />
        <SitesCard />
      </div>
    </SettingsPage>
  );
}
