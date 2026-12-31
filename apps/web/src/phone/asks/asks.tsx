import type { Approval, ApprovalDecision } from "@polen/shared";
import { ApprovalCard, asksPermission } from "../../components/approval-card.tsx";
import { feel } from "../touch.ts";
import { AskCard } from "./ask-card.tsx";
import "./asks.css";

export function PhoneAsk({
  approval,
  onDecided,
  onWrite,
}: {
  approval: Approval;
  onDecided: (decision: ApprovalDecision) => void;
  onWrite: () => void;
}) {
  if (asksPermission(approval)) return <AskCard approval={approval} onDecided={onDecided} onWrite={onWrite} />;
  return (
    <ApprovalCard
      approval={approval}
      onDecided={(decision) => {
        feel(decision === "deny" ? "tap" : "done");
        onDecided(decision);
      }}
    />
  );
}

export function PhoneAsks({
  pending,
  onDecided,
  onWrite,
}: {
  pending: Approval[];
  onDecided: (approval: Approval) => void;
  onWrite: () => void;
}) {
  if (pending.length === 0) return null;
  return (
    <div className="ph-asks" id="approval">
      {pending.map((approval) => (
        <PhoneAsk key={approval.id} approval={approval} onDecided={() => onDecided(approval)} onWrite={onWrite} />
      ))}
    </div>
  );
}
