import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  ConnectedBrowserList,
  LinkedBrowserList,
  gatewayBrowsersPath,
  type ConnectedBrowser,
  type LinkedBrowser,
} from "@polen/shared";
import {
  LinkSteps,
  linkFailureText,
  openExtensionStore,
  useBrowserLinkFlow,
} from "../../components/browser-link-flow.tsx";
import { SettingRow, SettingSection } from "../../components/setting-row.tsx";
import { ErrorState } from "../../components/states.tsx";
import { request } from "../../lib/api.ts";
import {
  browserCanLink,
  browserIdOf,
  extensionStatus,
  forgetThisBrowser,
  rememberLinkResume,
  takeLinkResume,
} from "../../lib/browser-link.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingRowsSkeleton } from "../../components/row-skeletons.tsx";

const resumeId = "settings";

export const linkedBrowserKeys = {
  list: ["user-browser", "linked"] as const,
  connected: ["user-browser", "connected"] as const,
  here: ["user-browser", "here"] as const,
};

export const linkedBrowserApi = {
  list: async () => LinkedBrowserList.parse(await request(gatewayBrowsersPath)).browsers,
  connected: async () => ConnectedBrowserList.parse(await request("/api/user-browser/links")).browsers,
  unlink: (id: string) => request<{ ok: true }>(`${gatewayBrowsersPath}/${id}`, { method: "DELETE" }),
};

export type BrowserRowState = { kind: "connected" } | { kind: "seen"; at: string } | { kind: "never" };

export function rowState(browser: LinkedBrowser, connected: ConnectedBrowser[]): BrowserRowState {
  if (connected.some((item) => item.id === browser.id)) return { kind: "connected" };
  return browser.lastSeenAt ? { kind: "seen", at: browser.lastSeenAt } : { kind: "never" };
}

export function LinkedBrowsersCard({ canLink = browserCanLink() }: { canLink?: boolean }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const listed = useQuery({ queryKey: linkedBrowserKeys.list, queryFn: linkedBrowserApi.list });
  const connected = useQuery({
    queryKey: linkedBrowserKeys.connected,
    queryFn: linkedBrowserApi.connected,
    refetchInterval: 15_000,
  });
  const here = useQuery({ queryKey: linkedBrowserKeys.here, queryFn: extensionStatus, enabled: canLink });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["user-browser"] });
  };
  const flow = useBrowserLinkFlow(refresh);
  const { start } = flow;
  const thisId = browserIdOf(here.data?.device ?? null);
  const unlink = useMutation({
    mutationFn: async (id: string) => {
      await linkedBrowserApi.unlink(id);
      if (id === thisId) await forgetThisBrowser();
    },
    onSettled: refresh,
  });

  useEffect(() => {
    if (canLink && takeLinkResume(resumeId)) start();
  }, [canLink, start]);

  const day = (at: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(at));
  const list = listed.data ?? [];
  const thisLinked = list.some((browser) => browser.id === thisId);
  const { phase, failure } = flow.state;
  const linkButton = (
    <button type="button" className="btn p sm" onClick={start} data-el="link-this-browser">
      {failure ? t("code.userBrowser.link.retry") : t("code.userBrowser.link.allow")}
    </button>
  );

  return (
    <SettingSection
      title={t("code.userBrowser.linked.title")}
      help={<p>{t("code.userBrowser.linked.note")}</p>}
      actions={canLink && phase === "idle" && list.length > 0 && !thisLinked ? linkButton : null}
    >
      {listed.isLoading ? <SettingRowsSkeleton rows={1} control="button" /> : null}
      {listed.isError ? <ErrorState error={listed.error} onRetry={() => void listed.refetch()} /> : null}
      {listed.isSuccess && list.length === 0 ? (
        <SettingRow
          label={t("code.userBrowser.linked.empty.title")}
          hint={canLink ? t("code.userBrowser.linked.empty.help") : t("code.userBrowser.link.unsupported")}
          control={canLink && phase === "idle" ? linkButton : null}
        />
      ) : null}
      {list.map((browser) => {
        const state = rowState(browser, connected.data ?? []);
        return (
          <SettingRow
            key={browser.id}
            className="linked-browser"
            label={browser.id === thisId ? `${browser.name} · ${t("code.userBrowser.linked.this")}` : browser.name}
            hint={t("code.userBrowser.linked.since", { date: day(browser.createdAt) })}
            control={
              <span className="linked-browser-end">
                <span className={`linked-browser-state linked-browser-state-${state.kind}`} role="status">
                  {state.kind === "connected"
                    ? t("code.userBrowser.linked.connected")
                    : state.kind === "seen"
                      ? t("code.userBrowser.linked.lastSeen", { date: day(state.at) })
                      : t("code.userBrowser.linked.never")}
                </span>
                <button
                  type="button"
                  className="btn g sm"
                  aria-label={t("code.userBrowser.linked.unlinkName", { name: browser.name })}
                  disabled={unlink.isPending}
                  onClick={() => unlink.mutate(browser.id)}
                >
                  {t("code.userBrowser.linked.unlink")}
                </button>
              </span>
            }
          />
        );
      })}
      {phase !== "idle" ? (
        <div className="linked-browser-flow" data-el="link-flow">
          <LinkSteps phase={phase} />
          <div className="row">
            {phase === "missing" ? (
              <>
                <button
                  type="button"
                  className="btn p sm"
                  onClick={() => {
                    rememberLinkResume(resumeId);
                    globalThis.location?.reload();
                  }}
                >
                  {t("code.userBrowser.link.added")}
                </button>
                <button type="button" className="btn sm" onClick={openExtensionStore}>
                  {t("code.userBrowser.step.reopen")}
                </button>
              </>
            ) : null}
            <span className="sp" />
            <button type="button" className="btn g sm" onClick={flow.cancel}>
              {t("code.userBrowser.step.cancel")}
            </button>
          </div>
        </div>
      ) : null}
      {failure ? (
        <div className="help err" role="alert">
          {t(linkFailureText[failure])}
        </div>
      ) : null}
      {unlink.isError ? (
        <div className="help err" role="alert">
          {t("code.userBrowser.linked.unlinkFailed")}
        </div>
      ) : null}
    </SettingSection>
  );
}
