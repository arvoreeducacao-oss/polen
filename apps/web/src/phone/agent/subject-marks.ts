import { CheckIcon, type Icon } from "@phosphor-icons/react";
import { ArrowCounterClockwiseIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import type { AgentSubject, PersonalAgentState } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { personalAgentApi, personalAgentKeys } from "../../screens/agents/personal/api.ts";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { withSubjectState } from "./subject-sections.ts";

export function markOf(subject: AgentSubject): { icon: Icon; label: MessageKey } {
  return subject.state === "done"
    ? { icon: ArrowCounterClockwiseIcon, label: "personalAgent.panel.reopen" }
    : { icon: CheckIcon, label: "personalAgent.panel.markDone" };
}

export function useSubjectMark(): (subject: AgentSubject) => void {
  const { t } = useI18n();
  const client = useQueryClient();
  const change = async (id: string, state: AgentSubject["state"]) => {
    await client.cancelQueries({ queryKey: personalAgentKeys.state });
    client.setQueryData<PersonalAgentState>(personalAgentKeys.state, (agent) =>
      agent ? withSubjectState(agent, id, state, new Date().toISOString()) : agent,
    );
    try {
      await personalAgentApi.updateSubject(id, { state });
      feel(state === "done" ? "done" : "tap");
      return true;
    } catch {
      feel("wrong");
      showToast({ text: t("personalAgent.error.unknown") });
      return false;
    } finally {
      void client.invalidateQueries({ queryKey: personalAgentKeys.all });
    }
  };
  return (subject) => {
    const { id, state, title } = subject;
    if (state === "done") return void change(id, "working");
    void change(id, "done").then((marked) => {
      if (!marked) return;
      showToast({
        text: t("phoneScreens.agent.subjects.marked", { title }),
        action: { label: t("phoneScreens.undo"), run: () => void change(id, state) },
      });
    });
  };
}
