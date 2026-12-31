import type { CodeSession } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";

export function useRunsOnLabel() {
  const { t } = useI18n();
  const mac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
  return (runsOn: CodeSession["runsOn"], device?: CodeSession["device"]) => {
    if (runsOn === "cloud") return t("code.runsOn.cloud");
    if (runsOn === "desktop") return device?.name ?? t("code.runsOn.yourMac");
    return mac ? t("code.runsOn.thisMac") : t("code.runsOn.thisComputer");
  };
}
