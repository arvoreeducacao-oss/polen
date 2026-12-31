import type { Preferences } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";

export const nameLimit = 60;

export function useGeneralOptions() {
  const { t } = useI18n();
  return {
    theme: [
      { value: "light", label: t("settings.themeLight") },
      { value: "dark", label: t("settings.themeDark") },
      { value: "system", label: t("settings.themeSystem") },
    ] satisfies { value: Preferences["theme"]; label: string }[],
    motion: [
      { value: "system", label: t("settings.motionSystem") },
      { value: "reduced", label: t("settings.motionReduced") },
      { value: "full", label: t("settings.motionFull") },
    ] satisfies { value: Preferences["motion"]; label: string }[],
    locale: [
      { value: "auto", label: t("prefs.languageAuto") },
      { value: "en", label: t("prefs.languageEnglish") },
      { value: "pt-BR", label: t("prefs.languagePortuguese") },
    ] satisfies { value: Preferences["locale"]; label: string }[],
  };
}
