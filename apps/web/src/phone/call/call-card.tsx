import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import type { AgentCallAnswer, AgentCardReaction, AgentVoiceCard, Approval } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { approvalDraft } from "../../screens/agents/personal/model.ts";
import { primaryLabel } from "../../screens/agents/personal/use-agent-approval.ts";
import { usePendingApprovals } from "../../screens/approvals/pending.ts";
import { previewOf, useAskTitle } from "../agent/agent-ask.tsx";
import { agentDestination } from "../destinations.ts";
import { useNeedsYou } from "../needs-you.ts";
import { feel } from "../touch.ts";
import { appCall } from "./app-call.ts";

const answerArrivesMs = 5_000;

function KnownAsk({ approval }: { approval: Approval }) {
  const draft = approvalDraft(approval);
  const { lead, text } = previewOf(draft, approval);
  return (
    <>
      <h2>{useAskTitle(approval, draft)}</h2>
      {lead ? <p className="ph-call-lead ph-cut">{lead}</p> : null}
      {text ? <p className="ph-call-more">{text}</p> : null}
    </>
  );
}

function send(answer: AgentCallAnswer): void {
  appCall()?.send(answer);
}

export function CallCard({ card, count }: { card: AgentVoiceCard; count: number }) {
  const { t, plural } = useI18n();
  const navigate = useNavigate();
  const approval = usePendingApprovals(3_000).data?.find(({ id }) => id === card.id);
  const place = useNeedsYou().find((item) => approval && item.conversationId === approval.conversationId);
  const [answered, setAnswered] = useState(false);
  useEffect(() => {
    if (!answered) return;
    const timer = window.setTimeout(() => setAnswered(false), answerArrivesMs);
    return () => window.clearTimeout(timer);
  }, [answered]);
  const answer = (reaction: AgentCardReaction, always = false) => {
    feel(reaction === "ok" ? "done" : "tap");
    setAnswered(true);
    send({ do: "decide", id: card.id, reaction, ...(always ? { always } : {}) });
  };
  return (
    <section className="ph-call-ask" aria-busy={answered} data-el="call-ask">
      <div className="ph-call-paper">
        {approval ? <KnownAsk approval={approval} /> : <h2>{card.title}</h2>}
        {count > 1 ? <p className="ph-call-lead">{plural("phoneScreens.call.moreAsks", count - 1)}</p> : null}
      </div>
      <div className="ph-call-answers">
        <button type="button" disabled={answered} onClick={() => answer("later")}>
          {t("personalAgent.card.notNow")}
        </button>
        {card.needsScreen ? (
          <button
            type="button"
            className="go"
            onClick={() => {
              feel("tap");
              void navigate(place?.to ?? agentDestination.path, { replace: true });
            }}
          >
            {t("phoneScreens.call.openAsk")}
          </button>
        ) : (
          <button type="button" className="go" disabled={answered} onClick={() => answer("ok")}>
            {t(approval ? primaryLabel[approvalDraft(approval).kind] : "personalAgent.card.allow")}
          </button>
        )}
        {card.offersAlways ? (
          <button type="button" className="wide" disabled={answered} onClick={() => answer("ok", true)}>
            {t("phoneScreens.call.always")}
          </button>
        ) : null}
      </div>
    </section>
  );
}
