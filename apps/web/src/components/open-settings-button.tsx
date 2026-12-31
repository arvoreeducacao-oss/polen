import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { bridgeToolName, OpenSettingsInput, openSettingsToolName, type ToolPart } from "@polen/shared";
import { api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { desktopPlatform } from "../lib/keyboard.ts";
import { keys } from "../lib/queries.ts";
import { settingsPageLabel, settingsPageLink } from "../screens/personalize/settings-links.tsx";

export function opensSettings(part: ToolPart): boolean {
  return part.status === "done" && bridgeToolName(part.name) === openSettingsToolName;
}

export function OpenSettingsButton({ part }: { part: ToolPart }) {
  const { t } = useI18n();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const parsed = OpenSettingsInput.safeParse(part.input);
  if (!parsed.success || me.isPending) return null;
  const link = settingsPageLink(parsed.data.page, me.data?.mode, desktopPlatform() !== null);
  if (!link) {
    return (
      <p className="open-settings faint">
        {t("chat.openSettingsDesktopOnly", { page: t(settingsPageLabel(parsed.data.page)) })}
      </p>
    );
  }
  const content = (
    <>
      <link.icon size={16} />
      {t("chat.openSettings", { page: t(link.label) })}
    </>
  );
  return (
    <div className="open-settings">
      {link.opensThisComputer ? (
        <a className="btn sm" href={link.to}>
          {content}
        </a>
      ) : (
        <Link className="btn sm" to={link.to}>
          {content}
        </Link>
      )}
    </div>
  );
}
