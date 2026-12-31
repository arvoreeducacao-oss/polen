import { useMemo } from "react";
import { agentSubjectLink, approvalPath, type AgentSubject, type Approval, type Conversation } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { pendingApprovals } from "../components/approval-card.tsx";
import { useI18n } from "../lib/i18n.tsx";
import { useRecentConversations } from "../lib/queries.ts";
import { usePersonalAgent } from "../screens/agents/personal/api.ts";
import { subjectGroups } from "../screens/agents/personal/model.ts";
import { usePendingApprovals } from "../screens/approvals/pending.ts";
import { approvalPlace, waitingWhat } from "../screens/approvals/waiting-notice.tsx";

export type NeedsYouItem = {
  id: string;
  from: "agent" | "approval" | "question";
  title: string;
  line: string | null;
  to: string;
  at: string;
  answers: boolean;
  conversationId: string;
};

export type AgentWaiting = {
  conversationIds: ReadonlySet<string>;
  subjects: readonly AgentSubject[];
};

export function needsYouItems(input: {
  agent: AgentWaiting | null;
  approvals: readonly Approval[];
  what: (approval: Approval) => string;
  place: (approval: Approval) => string | null;
  stateOf: (subject: AgentSubject) => string;
  agentName: string;
}): NeedsYouItem[] {
  const { agent } = input;
  const subjects = agent?.subjects ?? [];
  const covered = new Set(subjects.map((subject) => subject.conversationId));
  const fromAgent: NeedsYouItem[] = subjects.map((subject) => ({
    id: subject.id,
    from: "agent",
    title: subject.title,
    line: subject.statusLine || input.stateOf(subject),
    to: agentSubjectLink(subject.id),
    at: subject.updatedAt,
    answers: subject.waitingApprovals === 0,
    conversationId: subject.conversationId,
  }));
  const newest = new Map<string, Approval>();
  for (const approval of pendingApprovals([...input.approvals], [], new Set())) {
    if (!covered.has(approval.conversationId)) newest.set(approval.conversationId, approval);
  }
  const fromChats: NeedsYouItem[] = [...newest.values()].map((approval) => {
    const agentOwn = agent?.conversationIds.has(approval.conversationId) ?? false;
    const question = approval.kind === "question";
    return {
      id: approval.id,
      from: agentOwn ? "agent" : question ? "question" : "approval",
      title: input.what(approval),
      line: agentOwn ? input.agentName : input.place(approval),
      to: agentOwn ? "/agents" : approvalPath(approval.conversationId),
      at: approval.createdAt,
      answers: question,
      conversationId: approval.conversationId,
    };
  });
  const later = (a: NeedsYouItem, b: NeedsYouItem) => b.at.localeCompare(a.at);
  return [
    ...fromAgent.sort(later),
    ...fromChats.filter((item) => item.from === "agent").sort(later),
    ...fromChats.filter((item) => item.from !== "agent").sort(later),
  ];
}

export function useNeedsYou(titles?: readonly Conversation[]): NeedsYouItem[] {
  const { t } = useI18n();
  const pending = usePendingApprovals().data;
  const state = usePersonalAgent().data;
  const recents = useRecentConversations().data;
  const conversations = titles ?? recents;
  return useMemo(() => {
    const on = state && state.status !== "off" ? state : null;
    const agent: AgentWaiting | null = on?.homeConversationId
      ? {
          conversationIds: new Set([
            on.homeConversationId,
            ...[...on.subjects, ...on.themes].map((item) => item.conversationId),
          ]),
          subjects: subjectGroups(on.subjects).needsYou,
        }
      : null;
    return needsYouItems({
      agent,
      approvals: pending ?? [],
      what: (approval) => waitingWhat(approval, t),
      place: (approval) => approvalPlace(approval, conversations ?? []),
      stateOf: (subject) => t(`personalAgent.state.${subject.state}` as MessageKey),
      agentName: t("phoneScreens.needs.agent"),
    });
  }, [pending, state, conversations, t]);
}
