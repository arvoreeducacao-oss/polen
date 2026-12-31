import { useState } from "react";
import type { AgentCardReaction, AgentSource, Approval, ApprovalDecision } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { api } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { personalAgentApi } from "./api.ts";
import { approvalDraft, type DraftKind } from "./model.ts";

export const kindLabel: Record<DraftKind, MessageKey | null> = {
  email: "personalAgent.card.email",
  event: "personalAgent.card.event",
  message: "personalAgent.card.message",
  other: null,
};

export const primaryLabel: Record<DraftKind, MessageKey> = {
  email: "personalAgent.card.send",
  event: "personalAgent.card.accept",
  message: "personalAgent.card.send",
  other: "personalAgent.card.allow",
};

const alwaysLabel: Record<DraftKind, MessageKey> = {
  email: "personalAgent.card.alwaysSend",
  event: "personalAgent.card.alwaysAccept",
  message: "personalAgent.card.alwaysSend",
  other: "personalAgent.card.alwaysDo",
};

export const secondary: Record<DraftKind, { label: MessageKey; prefix: MessageKey }> = {
  email: { label: "personalAgent.card.edit", prefix: "personalAgent.card.editPrefix" },
  event: { label: "personalAgent.card.otherTime", prefix: "personalAgent.card.otherTimePrefix" },
  message: { label: "personalAgent.card.edit", prefix: "personalAgent.card.editPrefix" },
  other: { label: "personalAgent.card.notNow", prefix: "personalAgent.card.notNowPrefix" },
};

export type AgentApprovalAnswers = {
  onDecided: (decision: ApprovalDecision) => void;
  onReacted: (reaction: AgentCardReaction) => void;
  onRedraft: (prefix: string) => void;
};

export function useAgentApproval(
  approval: Approval,
  sources: AgentSource[],
  { onDecided, onReacted, onRedraft }: AgentApprovalAnswers,
) {
  const { t } = useI18n();
  const [always, setAlways] = useState(false);
  const [sending, setSending] = useState<ApprovalDecision | null>(null);
  const [failed, setFailed] = useState(false);
  const draft = approvalDraft(approval);
  const offersChannel = Boolean(approval.place);
  const offersAlways = approval.alwaysAllowed === true || offersChannel;

  const decide = async (decision: ApprovalDecision): Promise<boolean> => {
    setSending(decision);
    setFailed(false);
    try {
      if (decision === "allow_always" && offersChannel) {
        await personalAgentApi.postAloneFrom(approval.id);
        onDecided("allow_once");
        return true;
      }
      await api.decideApproval(approval.id, decision);
      onDecided(decision);
      if (decision === "deny") onRedraft(t(secondary[draft.kind].prefix));
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setSending(null);
    }
  };

  const react = async (reaction: AgentCardReaction): Promise<boolean> => {
    setSending(reaction === "ok" ? "allow_once" : "deny");
    setFailed(false);
    try {
      await personalAgentApi.reactToCard(approval.id, reaction);
      onReacted(reaction);
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setSending(null);
    }
  };

  return {
    draft,
    from: sources
      .slice(0, 2)
      .map((source) => (source.detail ? `${source.title} · ${source.detail}` : `${source.title} · ${source.app}`))
      .join(" · "),
    always,
    setAlways,
    offersAlways,
    alwaysLabel: offersChannel ? ("personalAgent.card.alwaysChannel" as const) : alwaysLabel[draft.kind],
    sending: sending !== null,
    failed,
    allow: () => decide(always && offersAlways ? "allow_always" : "allow_once"),
    refuse: () => decide("deny"),
    react,
  };
}
