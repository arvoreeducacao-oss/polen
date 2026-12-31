import { useCallback, useState } from "react";
import { SettingSection } from "../../components/setting-row.tsx";
import type { Preferences } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useSavePreferences } from "../../lib/queries.ts";
import { AllowEverythingSection } from "../../screens/personalize/allow-everything.tsx";
import { CommandGrantsSection } from "../../screens/personalize/command-grants.tsx";
import { DeviceRows } from "../../screens/personalize/device-rows.tsx";
import { nameLimit, useGeneralOptions } from "../../screens/personalize/general-options.ts";
import { ChoiceSheet } from "../choice-sheet.tsx";
import { NameForm } from "../name-form.tsx";
import { OpenRow } from "../rows.tsx";
import { Segments } from "../segments.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";

type Choosing = "name" | "locale" | "motion";

const labelOf = <Value extends string>(options: readonly { value: Value; label: string }[], value: Value) =>
  options.find((option) => option.value === value)?.label;

export function PhoneGeneralForm({ preferences }: { preferences: Preferences }) {
  const { t } = useI18n();
  const save = useSavePreferences();
  const options = useGeneralOptions();
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  const stop = useCallback(() => setChoosing(null), []);
  const change = (patch: Partial<Preferences>) => save.mutate(patch, { onError: () => feel("wrong") });
  const { name, theme, locale, motion } = preferences;
  return (
    <>
      <section className="set-section" aria-label={t("settings.theme")}>
        <div className="set-section-head">
          <h2 className="h2">{t("settings.theme")}</h2>
        </div>
        <Segments
          label={t("settings.theme")}
          options={options.theme}
          value={theme}
          onPick={(next) => change({ theme: next })}
        />
      </section>
      {save.isError ? (
        <p className="help err" role="alert">
          {t("prefs.saveFailed")}
        </p>
      ) : null}
      <div className="set-section">
        <div className="ph-group">
          <OpenRow
            label={t("prefs.nameLabel")}
            line={t("prefs.nameHelp")}
            value={name}
            onOpen={() => setChoosing("name")}
          />
          <OpenRow
            label={t("settings.language")}
            value={labelOf(options.locale, locale)}
            onOpen={() => setChoosing("locale")}
          />
          <OpenRow
            label={t("settings.motion")}
            line={t("settings.motionHelp")}
            value={labelOf(options.motion, motion)}
            onOpen={() => setChoosing("motion")}
          />
        </div>
      </div>
      <SettingSection>
        <DeviceRows preferences={preferences} />
      </SettingSection>
      <AllowEverythingSection />
      <CommandGrantsSection />
      {choosing === "name" ? (
        <Sheet title={t("prefs.nameLabel")} onClose={stop}>
          {(close) => (
            <NameForm
              label={t("prefs.nameLabel")}
              initial={name}
              placeholder={t("prefs.namePlaceholder")}
              maxLength={nameLimit}
              clears
              submit={t("common.save")}
              failed={t("prefs.saveFailed")}
              onDone={close}
              onSave={async (next) => {
                await save.mutateAsync({ name: next });
              }}
            />
          )}
        </Sheet>
      ) : null}
      {choosing === "locale" ? (
        <ChoiceSheet
          title={t("settings.language")}
          options={options.locale}
          value={locale}
          onPick={(next) => change({ locale: next })}
          onClose={stop}
        />
      ) : null}
      {choosing === "motion" ? (
        <ChoiceSheet
          title={t("settings.motion")}
          options={options.motion}
          value={motion}
          onPick={(next) => change({ motion: next })}
          onClose={stop}
        />
      ) : null}
    </>
  );
}
