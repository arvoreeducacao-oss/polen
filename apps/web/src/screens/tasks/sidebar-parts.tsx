import { ClockClockwiseIcon } from "@phosphor-icons/react";
import { TasksIcon } from "../../components/icons.tsx";
import { useMemo } from "react";
import { NavLink } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { useReportPerson, useScheduledConversations } from "./api.ts";

export function TasksNavLink() {
  const { t, locale } = useI18n();
  useReportPerson(locale);
  return (
    <NavLink className={({ isActive }) => `ni${isActive ? " on" : ""}`} to="/tasks" aria-label={t("tasks.nav")}>
      <TasksIcon size={21} />
      <span className="side-label">{t("tasks.nav")}</span>
    </NavLink>
  );
}

export function useScheduledConversationIds(): Set<string> {
  const scheduled = useScheduledConversations();
  return useMemo(
    () => new Set((scheduled.data ?? []).map((conversation) => conversation.conversationId)),
    [scheduled.data],
  );
}

export function ScheduledMark() {
  const { t } = useI18n();
  return <ClockClockwiseIcon size={12} className="tasks-scheduled" role="img" aria-label={t("tasks.scheduledRun")} />;
}
