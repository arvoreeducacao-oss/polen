import { WarningIcon } from "../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AllowEverything, AllowEverythingCompany, CompanyAlwaysAsk } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SettingRow, SettingSection, SettingSwitch } from "../../components/setting-row.tsx";
import { ErrorState } from "../../components/states.tsx";
import { request } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingRowsSkeleton } from "../../components/row-skeletons.tsx";

type AllowEverythingResponse = { allowEverything: AllowEverything; company: AllowEverythingCompany };

export const allowEverythingKey = ["allow-everything"] as const;

export const allowEverythingApi = {
  read: () => request<AllowEverythingResponse>("/api/settings/allow-everything"),
  save: (on: boolean) =>
    request<AllowEverythingResponse>("/api/settings/allow-everything", {
      method: "PUT",
      body: JSON.stringify({ on }),
    }),
};

type Translate = ReturnType<typeof useI18n>["t"];

export function allowEverythingHint(setting: AllowEverything, locale: string, t: Translate): string {
  if (!setting.changedAt) return t("allowEverything.off");
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" }).format(new Date(setting.changedAt));
  return setting.on ? t("allowEverything.onSince", { date }) : t("allowEverything.offSince", { date });
}

const companyAskLabels: Record<CompanyAlwaysAsk, MessageKey> = {
  publishCode: "company.policies.askPublish",
  sendMessages: "company.policies.askMessages",
  runCommands: "company.policies.askCommands",
};

function CompanyRules({ company }: { company: AllowEverythingCompany }) {
  const { t } = useI18n();
  return (
    <div className="set-hint" data-el="allow-everything-company" style={{ marginTop: 6 }}>
      <p style={{ margin: 0 }}>{t("allowEverything.companyRules")}</p>
      {!company.readable ? <p style={{ margin: "6px 0 0" }}>{t("allowEverything.companyUnreadable")}</p> : null}
      {company.alwaysAsk.length > 0 ? (
        <>
          <p style={{ margin: "6px 0 0" }}>{t("allowEverything.companyAsks")}</p>
          <ul style={{ margin: "2px 0 0", paddingInlineStart: 18 }}>
            {company.alwaysAsk.map((ask) => (
              <li key={ask}>{t(companyAskLabels[ask])}</li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

export function AllowEverythingSection() {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const setting = useQuery({ queryKey: allowEverythingKey, queryFn: allowEverythingApi.read });
  const save = useMutation({
    mutationFn: allowEverythingApi.save,
    onSuccess: (data) => {
      client.setQueryData(allowEverythingKey, data);
      setConfirming(false);
    },
  });
  const current = setting.data?.allowEverything;
  const company = setting.data?.company;
  return (
    <SettingSection title={t("allowEverything.title")} help={<p>{t("allowEverything.help")}</p>}>
      {setting.isLoading ? <SettingRowsSkeleton rows={1} control="switch" /> : null}
      {setting.isError ? <ErrorState error={setting.error} onRetry={() => void setting.refetch()} /> : null}
      {current ? (
        <SettingRow
          label={t("allowEverything.label")}
          hint={allowEverythingHint(current, locale, t)}
          control={
            <SettingSwitch
              label={t("allowEverything.label")}
              checked={current.on}
              disabled={save.isPending}
              onChange={(on) => (on ? setConfirming(!confirming) : save.mutate(false))}
            />
          }
        >
          {company ? <CompanyRules company={company} /> : null}
          {confirming && !current.on ? (
            <div className="notice" role="alert" data-el="allow-everything-warning" style={{ marginTop: 10 }}>
              <WarningIcon size={18} aria-hidden="true" />
              <div>
                <div className="nt">{t("allowEverything.warningTitle")}</div>
                <div className="nx">{t("allowEverything.warning")}</div>
                <div className="row" style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={save.isPending}
                    onClick={() => setConfirming(false)}
                  >
                    {t("allowEverything.keepAsking")}
                  </button>
                  <button
                    type="button"
                    className="btn sm danger"
                    disabled={save.isPending}
                    onClick={() => save.mutate(true)}
                  >
                    {t("allowEverything.turnOn")}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {save.isError ? (
            <div className="help err" role="alert">
              {t("allowEverything.saveFailed")}
            </div>
          ) : null}
        </SettingRow>
      ) : null}
    </SettingSection>
  );
}
