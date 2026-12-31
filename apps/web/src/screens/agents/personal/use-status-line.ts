import type { PersonalAgentState } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../../lib/i18n.tsx";
import { nextRunAt, upcomingLabel } from "./model.ts";

export function useStatusLine(
  agent: PersonalAgentState | undefined,
  withNext: MessageKey = "personalAgent.status.onNext",
): string {
  const { t, locale } = useI18n();
  if (!agent) return "";
  if (agent.overCap) return t("personalAgent.status.overCap");
  if (agent.status === "paused") return t("personalAgent.status.paused");
  if (agent.status === "off") return t("personalAgent.status.off");
  const next = nextRunAt(agent.upcoming);
  if (!next) return t("personalAgent.status.on");
  const time = upcomingLabel(next, {
    locale,
    timeZone: agent.timeZone,
    now: new Date(),
    dayLabel: (day) => t("personalAgent.next.day", { day }),
  });
  return t(withNext, { time });
}
