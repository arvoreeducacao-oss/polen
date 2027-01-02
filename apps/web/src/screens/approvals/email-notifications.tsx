import { EnvelopeSimpleIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { EmailNotificationChoices, EmailNotificationsUpdate, MyEmailNotifications } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SettingRow, SettingSection, SettingSwitch } from "../../components/setting-row.tsx";
import { ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { companyApi, companyKeys } from "../company/api.ts";
import { useCompanyMe } from "../company/queries.ts";
import { SettingRowsSkeleton } from "../../components/row-skeletons.tsx";

export const emailSectionId = "email";

type Topic = keyof EmailNotificationChoices;

const topics: { key: Topic; label: MessageKey; hint: MessageKey }[] = [
  { key: "shared", label: "emailNotify.shared", hint: "emailNotify.sharedHint" },
  { key: "comments", label: "emailNotify.comments", hint: "emailNotify.commentsHint" },
  { key: "spend", label: "emailNotify.spend", hint: "emailNotify.spendHint" },
  { key: "devices", label: "emailNotify.devices", hint: "emailNotify.devicesHint" },
];

function choiceChange(key: Topic, value: boolean): EmailNotificationsUpdate {
  return { [key]: value } as Pick<EmailNotificationChoices, Topic>;
}

export function withChange(current: MyEmailNotifications, change: EmailNotificationsUpdate): MyEmailNotifications {
  const { locale, ...choices } = change;
  return { ...current, choices: { ...current.choices, ...choices }, locale: locale ?? current.locale };
}

function useEmailNotifications() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: companyKeys.notifications, queryFn: companyApi.notifications });
  const save = useMutation({
    mutationFn: companyApi.saveNotifications,
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: companyKeys.notifications });
      const before = client.getQueryData<MyEmailNotifications>(companyKeys.notifications);
      if (before) client.setQueryData(companyKeys.notifications, withChange(before, change));
      return { before };
    },
    onError: (_error, _change, context) => {
      if (context?.before) client.setQueryData(companyKeys.notifications, context.before);
    },
    onSuccess: (saved) => client.setQueryData(companyKeys.notifications, saved),
  });
  return { query, save };
}

function EmailChoices({ company }: { company: string }) {
  const { t, locale } = useI18n();
  const { query, save } = useEmailNotifications();
  const { mutate } = save;
  const section = useRef<HTMLDivElement>(null);
  const languageSent = useRef(false);
  const settings = query.data;

  useEffect(() => {
    if (!settings || languageSent.current || settings.locale === locale) return;
    languageSent.current = true;
    mutate({ locale });
  }, [settings, locale, mutate]);

  useEffect(() => {
    if (settings && window.location.hash === `#${emailSectionId}`) section.current?.scrollIntoView({ block: "start" });
  }, [settings]);

  const title = t("emailNotify.title");
  return (
    <div id={emailSectionId} ref={section}>
      {query.isLoading ? (
        <SettingSection title={title}>
          <SettingRowsSkeleton rows={topics.length} control="switch" />
        </SettingSection>
      ) : query.error || !settings ? (
        <SettingSection title={title}>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </SettingSection>
      ) : (
        <SettingSection
          title={title}
          help={<p>{t("emailNotify.help")}</p>}
          actions={<span className="email-address">{t("emailNotify.sentTo", { email: settings.email })}</span>}
        >
          {settings.available ? null : (
            <div className="set-row email-note" role="status">
              <EnvelopeSimpleIcon size={16} className="accent" />
              <span>{t("emailNotify.notSetUp", { company })}</span>
            </div>
          )}
          {topics.map((topic) => (
            <SettingRow
              key={topic.key}
              label={t(topic.label)}
              hint={t(topic.hint)}
              control={
                <SettingSwitch
                  label={t(topic.label)}
                  checked={settings.choices[topic.key]}
                  disabled={save.isPending}
                  onChange={(value) => mutate(choiceChange(topic.key, value))}
                />
              }
            />
          ))}
          {save.isError ? (
            <div className="set-row email-note err" role="alert">
              <WarningCircleIcon size={16} />
              <span>{t("prefs.saveFailed")}</span>
            </div>
          ) : null}
        </SettingSection>
      )}
    </div>
  );
}

export function EmailNotifications() {
  const me = useCompanyMe();
  if (!me.data) return null;
  return <EmailChoices company={me.data.company.name} />;
}
