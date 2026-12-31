import { useQuery } from "@tanstack/react-query";
import { SettingRow } from "../../components/setting-row.tsx";
import { api, type Preferences } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { desktopPlatform } from "../../lib/keyboard.ts";
import { keys } from "../../lib/queries.ts";
import { DesktopVersionRow } from "../desktop-release/version-row.tsx";
import { QuickAskShortcutField } from "../quick/shortcut-field.tsx";
import { MicrophoneRow } from "./microphone-row.tsx";
import { settingsPageLink } from "./settings-links.tsx";

export function DeviceRows({ preferences }: { preferences: Preferences }) {
  const { t } = useI18n();
  const platform = desktopPlatform();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const shortcutPlace = me.data?.mode === "server" ? settingsPageLink("this_computer", "server", true) : null;
  return (
    <>
      <MicrophoneRow />
      {platform && me.data ? (
        <SettingRow
          label={t("quick.settings.title")}
          hint={shortcutPlace ? t("quick.settings.onThisComputer") : t("quick.settings.help")}
          control={
            shortcutPlace ? (
              <a className="btn sm" href={shortcutPlace.to}>
                {t("quick.settings.change")}
              </a>
            ) : (
              <QuickAskShortcutField value={preferences.quickAskShortcut} platform={platform} />
            )
          }
        />
      ) : null}
      <DesktopVersionRow />
    </>
  );
}
