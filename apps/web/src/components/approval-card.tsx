import { CheckIcon } from "@phosphor-icons/react";
import { BrowserIcon, HandIcon } from "./icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { isOutsideReads, userBrowserLinkMessageKey, type Approval, type ApprovalDecision } from "@polen/shared";
import { isMessageKey, type MessageKey } from "@polen/shared/i18n";
import { api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { BrowserLinkCard } from "./browser-link-card.tsx";
import { ChoiceCard, offersChoices } from "./choice-card.tsx";
import { ConnectPromptCard } from "./connect-prompt-card.tsx";
import { OutsideReadsCard } from "./outside-reads-card.tsx";
import { QuestionCard } from "./question-card.tsx";
import { SecretPromptCard } from "./secret-prompt-card.tsx";
import { isWritingStyleApproval, WritingStyleCard } from "./writing-style-card.tsx";

export function approvalHeading(
  approval: Approval,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): { title: string; subtitle: string | null } {
  const message = approval.message;
  if (message && isMessageKey(message.key)) return { title: t(message.key, message.params), subtitle: null };
  return { title: t(`approval.${approval.kind}` as MessageKey), subtitle: approval.title || null };
}

const commandAlwaysLabels: Partial<Record<string, MessageKey>> = {
  "code.approval.packages": "approval.allowAlwaysPackages",
  "code.approval.code": "approval.allowAlwaysCode",
  "code.approval.packagesAndCode": "approval.allowAlwaysPackagesAndCode",
  "code.approval.site": "approval.allowAlwaysReach",
};

export function alwaysChoice(approval: Approval): {
  label: MessageKey;
  help: MessageKey;
  vars: Record<string, string | number>;
  command: boolean;
} {
  const key = approval.message?.key ?? "";
  const vars = approval.message?.params ?? {};
  const commandLabel = commandAlwaysLabels[key];
  if (commandLabel) return { label: commandLabel, help: "approval.allowAlwaysCommandHelp", vars, command: true };
  if (key === "code.userBrowser.approval.site")
    return { label: "approval.allowAlwaysSite", help: "approval.allowAlwaysSiteHelp", vars, command: false };
  if (approval.kind !== "tool")
    return { label: "approval.allowAlwaysThis", help: "approval.allowAlwaysThisHelp", vars, command: false };
  return { label: "approval.allowAlways", help: "approval.allowAlwaysHelp", vars, command: false };
}

export function asksPermission(approval: Approval): boolean {
  if (approval.kind === "connector" || approval.kind === "secret" || approval.kind === "question") return false;
  const key = approval.message?.key;
  if (key === userBrowserLinkMessageKey || key === "code.userBrowser.approval.setup") return false;
  return !offersChoices(approval) && !isOutsideReads(approval) && !isWritingStyleApproval(approval);
}

export function pendingApprovals(loaded: Approval[], streamed: Approval[], decided: Set<string>): Approval[] {
  const latest = new Map<string, Approval>();
  for (const approval of [...loaded, ...streamed]) latest.set(approval.id, approval);
  return [...latest.values()]
    .filter((approval) => approval.status === "pending" && !decided.has(approval.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function useDecision(
  approval: Approval,
  {
    send,
    onDecided,
  }: {
    send?: ((decision: ApprovalDecision) => Promise<unknown>) | undefined;
    onDecided?: ((decision: ApprovalDecision) => void) | undefined;
  },
) {
  const [sending, setSending] = useState<ApprovalDecision | null>(null);
  const [failed, setFailed] = useState(false);
  const decide = async (decision: ApprovalDecision): Promise<boolean> => {
    setSending(decision);
    setFailed(false);
    try {
      await (send ? send(decision) : api.decideApproval(approval.id, decision));
      onDecided?.(decision);
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setSending(null);
    }
  };
  return { sending, failed, decide };
}

export function ApprovalCard({
  approval,
  onDecided,
  askWhyOnDeny = false,
  send,
  allowOnlyOn = null,
}: {
  approval: Approval;
  onDecided?: (decision: ApprovalDecision) => void;
  askWhyOnDeny?: boolean;
  send?: (decision: ApprovalDecision) => Promise<unknown>;
  allowOnlyOn?: string | null;
}) {
  const { t } = useI18n();
  const { sending, failed, decide } = useDecision(approval, { send, onDecided });
  if (approval.kind === "connector") return <ConnectPromptCard approval={approval} onDecided={onDecided} send={send} />;
  if (approval.kind === "secret") return <SecretPromptCard approval={approval} onDecided={onDecided} send={send} />;
  if (approval.kind === "question") return <QuestionCard approval={approval} onDecided={onDecided} send={send} />;
  if (offersChoices(approval))
    return <ChoiceCard approval={approval} onDecided={onDecided} send={send} allowOnlyOn={allowOnlyOn} />;
  if (isOutsideReads(approval))
    return <OutsideReadsCard approval={approval} onDecided={onDecided} send={send} allowOnlyOn={allowOnlyOn} />;
  if (approval.message?.key === userBrowserLinkMessageKey)
    return <BrowserLinkCard approval={approval} onDecided={onDecided} send={send} />;
  if (isWritingStyleApproval(approval))
    return <WritingStyleCard approval={approval} {...(onDecided ? { onDecided } : {})} {...(send ? { send } : {})} />;
  const setup = approval.message?.key === "code.userBrowser.approval.setup";
  const heading = setup ? { title: t("code.userBrowser.setup.title"), subtitle: null } : approvalHeading(approval, t);
  const always = alwaysChoice(approval);
  const offersAlways = approval.alwaysAllowed === true && !allowOnlyOn && !setup;
  const setupPoints = setup
    ? [t("code.userBrowser.setup.tabs"), t("code.userBrowser.setup.asks"), t("code.userBrowser.setup.secrets")]
    : [];

  return (
    <div
      className="card approval-card"
      role="alertdialog"
      aria-labelledby={`${approval.id}-title`}
      data-el="approve-command"
    >
      <div className="approval-card-body">
        <div className="approval-card-head">
          <span className="approval-card-icon" aria-hidden="true">
            {setup ? <BrowserIcon size={18} /> : <HandIcon size={18} />}
          </span>
          <div className="approval-card-text">
            <div className="approval-card-title" id={`${approval.id}-title`}>
              {heading.title}
            </div>
            {heading.subtitle ? <div className="approval-card-what">{heading.subtitle}</div> : null}
          </div>
        </div>
        {setup ? (
          <>
            {approval.detail.trim() ? (
              <p className="approval-card-reason" data-el="setup-reason">
                {t("code.userBrowser.setup.for", { reason: approval.detail.trim() })}
              </p>
            ) : null}
            <ul className="approval-card-points" data-el="setup-points">
              {setupPoints.map((point) => (
                <li key={point}>
                  <CheckIcon size={15} aria-hidden="true" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </>
        ) : approval.detail ? (
          <pre className="approval-card-detail">{approval.detail}</pre>
        ) : null}
        <div className="faint approval-card-note" hidden={setup}>
          {approval.source ? t("approval.in", { where: approval.source }) : null}
          {allowOnlyOn
            ? ` ${t("approval.allowOnlyOn", { name: allowOnlyOn })}`
            : !approval.sessionAllowed && !approval.alwaysAllowed
              ? ` ${t("approval.onceOnly")}`
              : offersAlways && always.command
                ? ` ${t(always.help)}`
                : ""}
        </div>
        {failed ? (
          <p className="help err" role="alert">
            {t("approval.failed")}
          </p>
        ) : null}
      </div>
      <div className="row approval-card-actions">
        {allowOnlyOn ? null : (
          <button
            className="btn p sm approval-card-allow"
            disabled={sending !== null}
            onClick={() => void decide("allow_once")}
            data-el="allow-once"
          >
            {setup ? t("code.userBrowser.setup.allow") : t("approval.allowOnce")}
          </button>
        )}
        {approval.sessionAllowed && !allowOnlyOn && !setup ? (
          <button
            className="btn sm"
            disabled={sending !== null}
            onClick={() => void decide("allow_session")}
            data-el="allow-session"
          >
            {t("approval.allowSession")}
          </button>
        ) : null}
        {offersAlways ? (
          <button
            className="btn sm"
            disabled={sending !== null}
            title={t(always.help)}
            onClick={() => void decide("allow_always")}
            data-el="allow-always"
          >
            {t(always.label, always.vars)}
          </button>
        ) : null}
        <button
          className={setup ? "btn g sm approval-card-deny approval-card-quiet" : "btn g sm approval-card-deny"}
          disabled={sending !== null}
          onClick={() => void decide("deny")}
          data-el="deny"
        >
          {askWhyOnDeny ? t("approval.denyWhy") : setup ? t("code.userBrowser.setup.notNow") : t("approval.deny")}
        </button>
      </div>
    </div>
  );
}

const none: Approval[] = [];

export function useOpenApprovals(conversationId: string, streamed: Approval[]) {
  const client = useQueryClient();
  const loaded = useQuery({
    queryKey: ["approvals", conversationId],
    queryFn: async () => (await api.approvals(conversationId)).approvals,
  });
  const [decided, setDecided] = useState<Set<string>>(() => new Set());
  const pending = useMemo(
    () => pendingApprovals(loaded.data ?? [], streamed, decided),
    [loaded.data, streamed, decided],
  );
  const markDecided = (approval: Approval) => {
    setDecided((current) => new Set(current).add(approval.id));
    void client.invalidateQueries({ queryKey: ["approvals", "pending"] });
  };
  return { loaded: loaded.data ?? none, pending, markDecided };
}

export function ConversationApprovals({ conversationId, streamed }: { conversationId: string; streamed: Approval[] }) {
  const { pending, markDecided } = useOpenApprovals(conversationId, streamed);
  if (pending.length === 0) return null;
  return (
    <div className="approval-stack" id="approval">
      {pending.map((approval) => (
        <ApprovalCard key={approval.id} approval={approval} onDecided={() => markDecided(approval)} />
      ))}
    </div>
  );
}
