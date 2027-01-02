import { CircleNotchIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { SettingRow, SettingSection } from "../../components/setting-row.tsx";
import { ErrorState } from "../../components/states.tsx";
import type { Preferences } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { usePreferences, useSavePreferences } from "../../lib/queries.ts";
import { usePhoneScreens } from "../../phone/phone-screens.ts";
import { PhoneGeneralForm } from "../../phone/settings/general-form.tsx";
import { DeviceRows } from "./device-rows.tsx";
import { nameLimit, useGeneralOptions } from "./general-options.ts";
import { SettingsPage } from "./settings-layout.tsx";
import { CommandGrantsSection } from "./command-grants.tsx";
import { AllowEverythingSection } from "./allow-everything.tsx";
import { SectionsSkeleton } from "./settings-skeletons.tsx";

function NameField({ initial }: { initial: string }) {
  const { t } = useI18n();
  const save = useSavePreferences();
  const [name, setName] = useState(initial);
  const commit = () => {
    const next = name.trim().slice(0, nameLimit);
    if (next === initial) return;
    save.mutate({ name: next });
  };
  return (
    <div style={{ width: 260, maxWidth: "100%" }}>
      <div className={`field${save.isError ? " err" : ""}`}>
        <input
          aria-label={t("prefs.nameLabel")}
          value={name}
          maxLength={nameLimit}
          placeholder={t("prefs.namePlaceholder")}
          onChange={(event) => {
            setName(event.target.value);
            if (!save.isIdle) save.reset();
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        {save.isPending ? <CircleNotchIcon size={14} className="spin faint" /> : null}
        {save.isSuccess ? <CheckCircleIcon size={14} className="accent" aria-label={t("prefs.saved")} /> : null}
      </div>
      {save.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </div>
      ) : null}
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          role="radio"
          aria-checked={option.value === value}
          className={option.value === value ? "on" : ""}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function GeneralForm({ preferences }: { preferences: Preferences }) {
  const { t } = useI18n();
  const save = useSavePreferences();
  const options = useGeneralOptions();
  return (
    <div>
      <SettingSection>
        <SettingRow
          label={t("prefs.nameLabel")}
          hint={t("prefs.nameHelp")}
          control={<NameField initial={preferences.name} />}
        />
        <SettingRow
          label={t("settings.theme")}
          control={
            <Segmented
              label={t("settings.theme")}
              value={preferences.theme}
              options={options.theme}
              onChange={(theme) => save.mutate({ theme })}
            />
          }
        />
        <SettingRow
          label={t("settings.motion")}
          hint={t("settings.motionHelp")}
          control={
            <Segmented
              label={t("settings.motion")}
              value={preferences.motion}
              options={options.motion}
              onChange={(motion) => save.mutate({ motion })}
            />
          }
        />
        <SettingRow
          label={t("settings.language")}
          control={
            <Segmented
              label={t("settings.language")}
              value={preferences.locale}
              options={options.locale}
              onChange={(locale) => save.mutate({ locale })}
            />
          }
        />
        <DeviceRows preferences={preferences} />
      </SettingSection>
      <AllowEverythingSection />
      <CommandGrantsSection />
      {save.isError ? (
        <div className="help err" role="alert" style={{ marginTop: 10 }}>
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </div>
      ) : null}
    </div>
  );
}

export function GeneralScreen() {
  const { t } = useI18n();
  const phone = usePhoneScreens();
  const preferences = usePreferences();
  return (
    <SettingsPage title={t("settings.general")}>
      {preferences.isLoading ? (
        <SectionsSkeleton sections={[4]} firstTitled={false} control="choice" />
      ) : preferences.error || !preferences.data ? (
        <ErrorState error={preferences.error} onRetry={() => void preferences.refetch()} />
      ) : phone ? (
        <PhoneGeneralForm preferences={preferences.data} />
      ) : (
        <GeneralForm preferences={preferences.data} />
      )}
    </SettingsPage>
  );
}
