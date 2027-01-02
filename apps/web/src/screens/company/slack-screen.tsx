import { CircleNotchIcon, SlackLogoIcon } from "@phosphor-icons/react";
import { KeyIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PutCompanySlackAppBody, type CompanySlackApp } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { companyApi, companyKeys } from "./api.ts";
import { formatCompanyDay } from "./format.ts";
import { useCompanyMe, useSlackApp } from "./queries.ts";
import { Dialog } from "./ui.tsx";
import "./company.css";
import { SlackSkeleton } from "../personalize/settings-skeletons.tsx";

const slackFailureText: Record<string, MessageKey> = {
  slack_bot_token_refused: "company.slack.failed.slack_bot_token_refused",
  slack_app_token_refused: "company.slack.failed.slack_app_token_refused",
  invalid: "company.slack.failed.invalid",
  unavailable: "company.slack.failed.unavailable",
};

export function slackFailureKey(error: unknown): MessageKey {
  return (error instanceof ApiError ? slackFailureText[error.code] : undefined) ?? "prefs.saveFailed";
}

export function slackTokensOf(botToken: string, appToken: string): PutCompanySlackAppBody | null {
  const parsed = PutCompanySlackAppBody.safeParse({ botToken, appToken });
  return parsed.success ? parsed.data : null;
}

export function SlackTokensDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [botToken, setBotToken] = useState("");
  const [appToken, setAppToken] = useState("");
  const tokens = slackTokensOf(botToken, appToken);
  const save = useMutation({
    mutationFn: (body: PutCompanySlackAppBody) => companyApi.saveSlackApp(body),
    onSuccess: (view) => {
      client.setQueryData(companyKeys.slackApp, view);
      onClose();
    },
  });
  const typed = botToken.trim() !== "" && appToken.trim() !== "";
  return (
    <Dialog labelledBy="company-slack-tokens" onClose={onClose}>
      <h2 className="h2" id="company-slack-tokens">
        {t("company.slack.dialogTitle")}
      </h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (tokens) save.mutate(tokens);
        }}
      >
        <label className="co-label">
          <span className="lbl">{t("company.slack.botToken")}</span>
          <span className="field mono">
            <KeyIcon size={14} className="muted" />
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="xoxb-"
              value={botToken}
              disabled={save.isPending}
              onChange={(event) => {
                setBotToken(event.target.value);
                save.reset();
              }}
            />
          </span>
          <span className="help">{t("company.slack.botTokenHelp")}</span>
        </label>
        <label className="co-label">
          <span className="lbl">{t("company.slack.appToken")}</span>
          <span className="field mono">
            <KeyIcon size={14} className="muted" />
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="xapp-"
              value={appToken}
              disabled={save.isPending}
              onChange={(event) => {
                setAppToken(event.target.value);
                save.reset();
              }}
            />
          </span>
          <span className="help">{t("company.slack.appTokenHelp")}</span>
        </label>
        <p className="help">{t("company.slack.tokensHelp")}</p>
        {save.isError || (typed && !tokens) ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t(save.isError ? slackFailureKey(save.error) : "company.slack.failed.invalid")}
          </div>
        ) : null}
        <div className="dialog-actions">
          <span className="faint co-grow co-small">{t("company.addKey.audit")}</span>
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!tokens || save.isPending}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("company.slack.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function SlackAppCard({
  app,
  timeZone,
  onReplace,
}: {
  app: CompanySlackApp;
  timeZone: string;
  onReplace: () => void;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => companyApi.removeSlackApp(),
    onSuccess: () => {
      setConfirming(false);
      void client.invalidateQueries({ queryKey: companyKeys.slackApp });
    },
  });
  return (
    <div className="card co-card co-slack">
      <div className="co-card-title">
        <SlackLogoIcon size={16} />
        {t("company.slack.connectedTo", { workspace: app.teamName ?? "" })}
      </div>
      <div className="co-slack-facts">
        <span className="faint">{t("company.slack.bot")}</span>
        <span>@{app.botName}</span>
        {app.updatedAt ? (
          <>
            <span className="faint">{t("company.slack.updated")}</span>
            <span>{formatCompanyDay(app.updatedAt, locale, timeZone)}</span>
          </>
        ) : null}
      </div>
      {confirming ? (
        <div className="co-slack-actions" role="group" aria-label={t("company.slack.remove")}>
          <span className="co-grow">{t("company.slack.removeConfirm")}</span>
          <button type="button" className="btn sm" onClick={() => setConfirming(false)} disabled={remove.isPending}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn sm danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {remove.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("company.slack.remove")}
          </button>
        </div>
      ) : (
        <div className="co-slack-actions">
          <button type="button" className="btn sm" onClick={onReplace}>
            {t("company.slack.replace")}
          </button>
          <button type="button" className="btn sm danger" onClick={() => setConfirming(true)}>
            {t("company.slack.remove")}
          </button>
        </div>
      )}
      {remove.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("company.slack.removeFailed")}
        </div>
      ) : null}
    </div>
  );
}

export function SlackScreen() {
  const { t } = useI18n();
  const me = useCompanyMe();
  const slack = useSlackApp();
  const [editing, setEditing] = useState(false);
  const timeZone = me.data?.company.timeZone ?? "UTC";

  return (
    <SettingsPage title={t("company.slack.title")}>
      <div className="co-page">
        <p className="sub2">{t("company.slack.intro")}</p>
        {slack.isLoading ? (
          <SlackSkeleton />
        ) : slack.error || !slack.data ? (
          <ErrorState error={slack.error} onRetry={() => void slack.refetch()} />
        ) : slack.data.configured ? (
          <SlackAppCard app={slack.data} timeZone={timeZone} onReplace={() => setEditing(true)} />
        ) : (
          <EmptyState icon={<SlackLogoIcon size={24} />} title={t("company.slack.empty")}>
            <p className="sub2">{t("company.slack.emptyHelp")}</p>
            <button type="button" className="btn p" onClick={() => setEditing(true)}>
              {t("company.slack.connect")}
            </button>
          </EmptyState>
        )}
      </div>
      {editing ? <SlackTokensDialog onClose={() => setEditing(false)} /> : null}
    </SettingsPage>
  );
}
