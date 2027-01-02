import { CircleNotchIcon, XIcon } from "@phosphor-icons/react";
import { HandIcon } from "../../components/icons.tsx";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router";
import { appIdOfConversation, approvalPath, type Approval, type Conversation } from "@polen/shared";
import { approvalHeading, pendingApprovals } from "../../components/approval-card.tsx";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { desktopPlatform } from "../../lib/keyboard.ts";
import { usePhoneWidth } from "../../lib/layout.tsx";
import { keys, useRecentConversations } from "../../lib/queries.ts";
import { useDesktopApprovalAlerts } from "./desktop-alerts.ts";
import { useCloseAnsweredNotifications, usePendingApprovals, useRelayedApprovals } from "./pending.ts";
import { useNotificationsOnByDefault, usePushNotifications, type PushState } from "./push-switch.tsx";
import { useAgentConversationIds } from "../agents/personal/home-card.tsx";
import { usePhoneScreens } from "../../phone/phone-screens.ts";
import "./waiting-notice.css";

export function viewedConversationId(pathname: string): string | null {
  const match = /^\/c\/([^/]+)\/?$/.exec(pathname);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function waitingElsewhere(approvals: readonly Approval[], viewing: string | null): Approval[] {
  return approvals.filter((approval) => approval.conversationId !== viewing);
}

export function hasUnhidden(waiting: readonly Approval[], hidden: ReadonlySet<string>): boolean {
  return waiting.some((approval) => !hidden.has(approval.id));
}

export function approvalPlace(approval: Approval, conversations: readonly Conversation[]): string | null {
  if (appIdOfConversation(approval.conversationId) === null) {
    const title = conversations.find((conversation) => conversation.id === approval.conversationId)?.title;
    if (title) return title;
  }
  return approval.source || null;
}

export function waitingWhat(approval: Approval, t: Parameters<typeof approvalHeading>[1]): string {
  if (approval.kind === "question" && approval.title) return approval.title;
  return approvalHeading(approval, t).title;
}

export type NotifyOffer = "offer" | "working" | "failed" | "blocked" | null;

export function notifyOffer(input: {
  push: PushState;
  permission: NotificationPermission | null;
  dismissed: boolean;
  desktop: boolean;
}): NotifyOffer {
  if (input.desktop) return null;
  if (input.push === "working") return "working";
  if (input.push === "failed") return "failed";
  if (input.dismissed) return null;
  if (input.push === "blocked") return "blocked";
  if (input.push === "off" && input.permission === "default") return "offer";
  return null;
}

const offerDismissedKey = "polen-approval-offer-dismissed";

function readOfferDismissed(): boolean {
  try {
    return localStorage.getItem(offerDismissedKey) === "1";
  } catch {
    return false;
  }
}

function useOfferDismissed(): [boolean, () => void] {
  const [dismissed, setDismissed] = useState(readOfferDismissed);
  const dismiss = useCallback(() => {
    setDismissed(true);
    try {
      localStorage.setItem(offerDismissedKey, "1");
    } catch {
      return;
    }
  }, []);
  return [dismissed, dismiss];
}

function useWaitingTitle(count: number): void {
  const { t } = useI18n();
  useEffect(() => {
    if (count === 0) return;
    const base = document.title;
    document.title = t("approvals.notice.tabTitle", { count, title: base });
    return () => {
      document.title = base;
    };
  }, [count, t]);
}

function notificationPermission(): NotificationPermission | null {
  return typeof Notification === "undefined" ? null : Notification.permission;
}

export function WaitingNoticeView({
  count,
  questions = false,
  what,
  where,
  to,
  offer,
  onHide,
  onTurnOn,
  onNotNow,
}: {
  count: number;
  questions?: boolean;
  what: string;
  where: string | null;
  to: string;
  offer: NotifyOffer;
  onHide: () => void;
  onTurnOn: () => void;
  onNotNow: () => void;
}) {
  const { t, plural } = useI18n();
  return (
    <section className="waiting-notice" aria-labelledby="waiting-notice-title" data-el="waiting-notice">
      <span className="waiting-notice-icon" aria-hidden="true">
        <HandIcon size={16} />
      </span>
      <div className="waiting-notice-body">
        <h2 className="waiting-notice-title" id="waiting-notice-title">
          {questions ? plural("question.notice", count) : plural("approvals.notice.title", count)}
        </h2>
        <p className="waiting-notice-what">
          {what}
          {where ? ` ${t("approvals.notice.in", { where })}` : null}
        </p>
        <div className="waiting-notice-actions">
          <Link className="btn sm p" to={to} data-el="open-request">
            {questions ? t("question.answer") : t("approvals.notice.open")}
          </Link>
          {count > 1 ? <span className="waiting-notice-more">{plural("approvals.notice.more", count - 1)}</span> : null}
        </div>
        {offer === "offer" || offer === "working" || offer === "failed" ? (
          <div className="waiting-notice-offer">
            <p>{offer === "failed" ? t("approvals.push.failed") : t("approvals.notice.offer")}</p>
            <div className="waiting-notice-actions">
              <button
                className="btn sm"
                disabled={offer === "working"}
                onClick={onTurnOn}
                data-el="turn-on-notifications"
              >
                {offer === "working" ? <CircleNotchIcon size={14} className="spin" aria-hidden="true" /> : null}
                {t("approvals.notice.turnOn")}
              </button>
              <button className="btn sm g" disabled={offer === "working"} onClick={onNotNow}>
                {t("approvals.notice.notNow")}
              </button>
            </div>
          </div>
        ) : null}
        {offer === "blocked" ? (
          <div className="waiting-notice-offer">
            <p>{t("approvals.notice.blocked")}</p>
            <div className="waiting-notice-actions">
              <button className="btn sm g" onClick={onNotNow}>
                {t("approvals.notice.notNow")}
              </button>
            </div>
          </div>
        ) : null}
      </div>
      <button
        className="ib waiting-notice-hide"
        aria-label={t("approvals.notice.hide")}
        title={t("approvals.notice.hide")}
        onClick={onHide}
      >
        <XIcon size={14} aria-hidden="true" />
      </button>
    </section>
  );
}

export function useNotifyOffer(): { offer: NotifyOffer; turnOn: () => void; dismiss: () => void } {
  const push = usePushNotifications();
  const [dismissed, dismiss] = useOfferDismissed();
  const offer = notifyOffer({
    push: push.state,
    permission: notificationPermission(),
    dismissed,
    desktop: desktopPlatform() !== null,
  });
  return { offer, turnOn: () => void push.turnOn(), dismiss };
}

function WaitingCard({
  waiting,
  place,
  onHide,
}: {
  waiting: readonly Approval[];
  place: (approval: Approval) => string | null;
  onHide: () => void;
}) {
  const { t } = useI18n();
  const { offer, turnOn, dismiss } = useNotifyOffer();
  const first = waiting[0];
  if (!first) return null;
  return (
    <WaitingNoticeView
      count={waiting.length}
      questions={waiting.every((approval) => approval.kind === "question")}
      what={waitingWhat(first, t)}
      where={place(first)}
      to={approvalPath(first.conversationId)}
      offer={offer}
      onHide={onHide}
      onTurnOn={turnOn}
      onNotNow={dismiss}
    />
  );
}

export function WaitingNotice() {
  const { t, plural } = useI18n();
  const location = useLocation();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const linkedDesktop = desktopPlatform() !== null && me.data?.mode === "server";
  const webPush = desktopPlatform() === null && notificationPermission() === "granted";
  useNotificationsOnByDefault(desktopPlatform() === null);
  const pending = usePendingApprovals(10_000, linkedDesktop);
  const { relayed, server } = useRelayedApprovals(webPush, 10_000);
  const recents = useRecentConversations();
  const viewing = viewedConversationId(location.pathname);
  const all = useMemo(() => pendingApprovals(pending.data ?? [], [], new Set()), [pending.data]);
  const phone = usePhoneWidth();
  const agentCardShown =
    location.pathname === "/agents" ||
    location.pathname.startsWith("/agents/me") ||
    (phone && location.pathname === "/");
  const agentIds = useAgentConversationIds(agentCardShown);
  const waiting = useMemo(
    () => waitingElsewhere(all, viewing).filter((approval) => !agentIds.has(approval.conversationId)),
    [all, viewing, agentIds],
  );
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const phoneScreens = usePhoneScreens();
  const announced = hasUnhidden(waiting, hidden);
  const shown = announced && !phoneScreens;
  const conversations = recents.data;
  const place = useCallback((approval: Approval) => approvalPlace(approval, conversations ?? []), [conversations]);
  const describe = useCallback(
    (approval: Approval) => {
      const where = place(approval);
      const what = waitingWhat(approval, t);
      return where ? `${what} ${t("approvals.notice.in", { where })}` : what;
    },
    [place, t],
  );
  useWaitingTitle(all.length);
  useCloseAnsweredNotifications(webPush && Boolean(pending.data) && (!server || Boolean(relayed.data)), [
    ...all.map((approval) => approval.id),
    ...(relayed.data ?? []).flatMap((desktop) => desktop.approvals.map((approval) => approval.id)),
  ]);
  useDesktopApprovalAlerts({
    enabled: linkedDesktop,
    approvals: pending.data ? all : null,
    viewing,
    describe,
  });

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">
        {announced ? plural("approvals.notice.title", waiting.length) : ""}
      </div>
      {shown ? (
        <WaitingCard
          waiting={waiting}
          place={place}
          onHide={() => setHidden(new Set(waiting.map((approval) => approval.id)))}
        />
      ) : null}
    </>
  );
}
