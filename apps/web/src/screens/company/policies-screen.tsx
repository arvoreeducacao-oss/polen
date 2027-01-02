import { WarningCircleIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  companyAllowsBrowser,
  companyAllowsUserBrowser,
  companyCodeAgents,
  type CompanyCodeAgent,
  type CompanyPolicies,
  type CompanyPoliciesView,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SelectMenu } from "../../components/select-menu.tsx";
import { SettingOptions, SettingRow, SettingSection, SettingSwitch } from "../../components/setting-row.tsx";
import { ErrorState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { companyApi, companyKeys } from "./api.ts";
import { retentionChoices, retentionValue, toggleAgent, wherePlaces } from "./policies.ts";
import { useCompanyMe, usePolicies } from "./queries.ts";
import "./company.css";
import { SectionsSkeleton } from "../personalize/settings-skeletons.tsx";

const askRows: { key: keyof CompanyPolicies["alwaysAsk"]; label: MessageKey }[] = [
  { key: "publishCode", label: "company.policies.askPublish" },
  { key: "sendMessages", label: "company.policies.askMessages" },
  { key: "runCommands", label: "company.policies.askCommands" },
];

const agentText: Record<CompanyCodeAgent, MessageKey> = {
  moss: "company.policies.agentPolen",
  claude_code: "company.policies.agentClaudeCode",
  codex: "company.policies.agentCodex",
};

function PolicyCards({ view, company }: { view: CompanyPoliciesView; company: string }) {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const [conflict, setConflict] = useState(false);
  const save = useMutation({
    mutationFn: (next: CompanyPolicies) => companyApi.putPolicies(view.version, next),
    onMutate: () => setConflict(false),
    onSuccess: (result) => client.setQueryData(companyKeys.policies, result),
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) setConflict(true);
      void client.invalidateQueries({ queryKey: companyKeys.policies });
    },
  });
  const policies = view.policies;
  const busy = save.isPending;
  const change = (next: CompanyPolicies) => save.mutate(next);
  const retentionLabel = (days: number | null) =>
    days === null
      ? t("company.policies.forever")
      : days % 365 === 0
        ? plural("company.policies.years", days / 365)
        : days % 30 === 0
          ? plural("company.policies.months", days / 30)
          : plural("company.policies.days", days);

  return (
    <>
      {conflict ? (
        <div className="notice error" role="alert">
          <WarningCircleIcon size={18} />
          <div className="nt">{t("company.policies.conflict")}</div>
        </div>
      ) : save.isError ? (
        <div className="notice error" role="alert">
          <WarningCircleIcon size={18} />
          <div className="nt">{t("prefs.saveFailed")}</div>
        </div>
      ) : null}
      <SettingSection title={t("company.policies.bringTitle")}>
        <SettingRow
          label={t("company.policies.ownPlans")}
          hint={t("company.policies.ownPlansHelp")}
          more={<p>{t("company.policies.ownPlansMore", { company })}</p>}
          control={
            <SettingSwitch
              label={t("company.policies.ownPlans")}
              checked={policies.bring.ownPlans}
              disabled={busy}
              onChange={(value) => change({ ...policies, bring: { ...policies.bring, ownPlans: value } })}
            />
          }
        />
        <SettingRow
          label={t("company.policies.ownApiKeys")}
          hint={t(policies.bring.ownApiKeys ? "company.policies.ownApiKeysOn" : "company.policies.ownApiKeysOff", {
            company,
          })}
          control={
            <SettingSwitch
              label={t("company.policies.ownApiKeys")}
              checked={policies.bring.ownApiKeys}
              disabled={busy}
              onChange={(value) => change({ ...policies, bring: { ...policies.bring, ownApiKeys: value } })}
            />
          }
        />
        <SettingRow
          label={t("company.policies.localModels")}
          hint={t("company.policies.localModelsHelp")}
          more={<p>{t("company.policies.localModelsMore")}</p>}
          control={
            <SettingSwitch
              label={t("company.policies.localModels")}
              checked={policies.bring.localModels}
              disabled={busy}
              onChange={(value) => change({ ...policies, bring: { ...policies.bring, localModels: value } })}
            />
          }
        />
      </SettingSection>

      <SettingSection title={t("company.policies.privacyTitle")}>
        <SettingRow
          label={t("company.policies.incognito")}
          hint={t("company.policies.incognitoHelp")}
          more={<p>{t("company.policies.incognitoMore")}</p>}
          control={
            <SettingSwitch
              label={t("company.policies.incognito")}
              checked={policies.privacy.incognito}
              disabled={busy}
              onChange={(value) => change({ ...policies, privacy: { ...policies.privacy, incognito: value } })}
            />
          }
        />
        <SettingRow
          label={t("company.policies.retention")}
          hint={t("company.policies.retentionHelp")}
          control={
            <SelectMenu
              label={t("company.policies.retention")}
              value={retentionValue(policies.privacy.chatRetentionDays)}
              disabled={busy}
              groups={[
                {
                  options: retentionChoices(policies.privacy.chatRetentionDays).map((days) => ({
                    value: retentionValue(days),
                    label: retentionLabel(days),
                  })),
                },
              ]}
              onChange={(value) =>
                change({
                  ...policies,
                  privacy: { ...policies.privacy, chatRetentionDays: value === "forever" ? null : Number(value) },
                })
              }
            />
          }
        />
        <SettingRow
          label={t("company.policies.exportAll")}
          hint={t("company.policies.exportAllHelp")}
          control={
            <SettingSwitch
              label={t("company.policies.exportAll")}
              checked={policies.privacy.exportAll}
              disabled={busy}
              onChange={(value) => change({ ...policies, privacy: { ...policies.privacy, exportAll: value } })}
            />
          }
        />
        <SettingRow
          label={t("company.policies.offlineChats")}
          hint={t("company.policies.offlineChatsHelp")}
          more={<p>{t("company.policies.offlineChatsMore")}</p>}
          control={
            <SettingSwitch
              label={t("company.policies.offlineChats")}
              checked={policies.privacy.offlineChats}
              disabled={busy}
              onChange={(value) => change({ ...policies, privacy: { ...policies.privacy, offlineChats: value } })}
            />
          }
        />
      </SettingSection>

      <SettingSection title={t("company.policies.codeTitle")}>
        <SettingRow
          label={t("company.policies.where")}
          control={
            <SettingOptions
              label={t("company.policies.where")}
              options={[
                { value: "computer", label: t("company.policies.whereComputer") },
                { value: "cloud", label: t("company.policies.whereCloud") },
              ]}
              selected={wherePlaces(policies.code.where)}
              disabled={busy}
              keepOne
              onToggle={(place) =>
                change({
                  ...policies,
                  code: { ...policies.code, where: { ...policies.code.where, [place]: !policies.code.where[place] } },
                })
              }
            />
          }
        />
        <SettingRow
          label={t("company.policies.agents")}
          hint={t("company.policies.agentsHelp")}
          control={
            <SettingOptions
              label={t("company.policies.agents")}
              options={companyCodeAgents.map((agent) => ({ value: agent, label: t(agentText[agent]) }))}
              selected={policies.code.agents}
              disabled={busy}
              keepOne
              onToggle={(agent) =>
                change({ ...policies, code: { ...policies.code, agents: toggleAgent(policies.code.agents, agent) } })
              }
            />
          }
        />
        <SettingRow
          label={t("company.policies.browser")}
          hint={t("company.policies.browserHelp")}
          more={<p>{t("company.policies.browserMore")}</p>}
          control={
            <SettingSwitch
              label={t("company.policies.browser")}
              checked={companyAllowsBrowser(policies)}
              disabled={busy}
              onChange={(value) => change({ ...policies, code: { ...policies.code, browser: value } })}
            />
          }
        />
        <SettingRow
          label={t("company.policies.userBrowser")}
          hint={t("company.policies.userBrowserHelp")}
          more={<p>{t("company.policies.userBrowserMore")}</p>}
          control={
            <SettingSwitch
              label={t("company.policies.userBrowser")}
              checked={companyAllowsUserBrowser(policies)}
              disabled={busy || !companyAllowsBrowser(policies)}
              onChange={(value) => change({ ...policies, code: { ...policies.code, userBrowser: value } })}
            />
          }
        />
      </SettingSection>

      <SettingSection title={t("company.policies.askTitle")} help={<p>{t("company.policies.askHelp")}</p>}>
        {askRows.map(({ key, label }) => (
          <SettingRow
            key={key}
            label={t(label)}
            hint={policies.alwaysAsk[key] ? t("company.policies.askEveryTime") : t("company.policies.askEachPerson")}
            control={
              <SettingSwitch
                label={t(label)}
                checked={policies.alwaysAsk[key]}
                disabled={busy}
                onChange={(value) => change({ ...policies, alwaysAsk: { ...policies.alwaysAsk, [key]: value } })}
              />
            }
          />
        ))}
      </SettingSection>
    </>
  );
}

export function PoliciesScreen() {
  const { t, plural } = useI18n();
  const me = useCompanyMe();
  const view = usePolicies();
  return (
    <SettingsPage
      title={t("company.policies.title")}
      help={
        <>
          <p>{t("company.models.applyNote")}</p>
          {view.data ? <p>{plural("company.policies.appliesTo", view.data.people)}</p> : null}
        </>
      }
    >
      <div className="co-page">
        {view.isLoading ? (
          <SectionsSkeleton sections={[3, 4, 3]} />
        ) : view.error || !view.data ? (
          <ErrorState error={view.error} onRetry={() => void view.refetch()} />
        ) : (
          <PolicyCards view={view.data} company={me.data?.company.name ?? ""} />
        )}
      </div>
    </SettingsPage>
  );
}
