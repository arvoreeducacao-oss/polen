import { CheckCircleIcon, XCircleIcon } from "../../components/icons.tsx";
import type { Approval, Message } from "@polen/shared";
import { approvalHeading, asksPermission } from "../../components/approval-card.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import "./asks.css";

export function latestApprovals(loaded: readonly Approval[], streamed: readonly Approval[]): Approval[] {
  const latest = new Map<string, Approval>();
  for (const approval of [...loaded, ...streamed]) {
    const settled = latest.get(approval.id);
    if (!settled || settled.status === "pending") latest.set(approval.id, approval);
  }
  return [...latest.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function decisionsIn(
  message: Pick<Message, "id" | "createdAt" | "finishedAt">,
  approvals: readonly Approval[],
): Approval[] {
  const from = Date.parse(message.createdAt);
  const to = message.finishedAt ? Date.parse(message.finishedAt) : Infinity;
  return approvals.filter((approval) => {
    if (approval.status !== "allowed" && approval.status !== "denied") return false;
    if (approval.decidedBy === "allow_everything" || !asksPermission(approval)) return false;
    if (approval.messageId) return approval.messageId === message.id;
    const asked = Date.parse(approval.createdAt);
    return asked >= from && asked <= to;
  });
}

export function Decisions({ decided }: { decided: readonly Approval[] }) {
  const { t, plural } = useI18n();
  const what = (approval: Approval) => {
    const heading = approvalHeading(approval, t);
    return (heading.subtitle ?? heading.title).replace(/\?$/, "");
  };
  const lines = [
    { status: "allowed", one: "phoneScreens.ask.allowed", many: "phoneScreens.ask.allowedMany" },
    { status: "denied", one: "phoneScreens.ask.denied", many: "phoneScreens.ask.deniedMany" },
  ] as const;
  return lines.map(({ status, one, many }) => {
    const answers = decided.filter((approval) => approval.status === status);
    const [first] = answers;
    if (!first) return null;
    const Mark = status === "allowed" ? CheckCircleIcon : XCircleIcon;
    return (
      <p key={status} className="ph-decided" data-status={status}>
        <Mark size={18} weight="fill" aria-hidden="true" />
        <span className="ph-two">
          {answers.length > 1 ? plural(many, answers.length) : t(one, { what: what(first) })}
        </span>
      </p>
    );
  });
}
