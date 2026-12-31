import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { appIdOfConversation, approvalPath, type Approval } from "@polen/shared";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";

export type AlertChanges = { show: Approval[]; close: string[]; seen: Set<string> };

export function alertChanges(input: {
  pending: readonly Approval[];
  seen: ReadonlySet<string> | null;
  shown: ReadonlySet<string>;
  viewing: string | null;
  watching: boolean;
}): AlertChanges {
  const pendingIds = new Set(input.pending.map((approval) => approval.id));
  const close = [...input.shown].filter((id) => !pendingIds.has(id));
  if (input.seen === null) return { show: [], close, seen: pendingIds };
  const seen = new Set(input.seen);
  const show: Approval[] = [];
  for (const approval of input.pending) {
    if (seen.has(approval.id)) continue;
    seen.add(approval.id);
    if (input.watching && approval.conversationId === input.viewing) continue;
    show.push(approval);
  }
  return { show, close, seen };
}

export async function canShowDesktopAlert(
  approval: Approval,
  lookup: (id: string) => Promise<{ conversation: { incognito: boolean } }> = api.conversation,
): Promise<boolean> {
  if (appIdOfConversation(approval.conversationId) !== null) return true;
  try {
    return (await lookup(approval.conversationId)).conversation.incognito === false;
  } catch {
    return false;
  }
}

function watchingThisWindow(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

export function useDesktopApprovalAlerts({
  enabled,
  approvals,
  viewing,
  describe,
}: {
  enabled: boolean;
  approvals: readonly Approval[] | null;
  viewing: string | null;
  describe: (approval: Approval) => string;
}): void {
  const { t } = useI18n();
  const navigate = useNavigate();
  const seen = useRef<Set<string> | null>(null);
  const active = useRef(new Set<string>());
  const shown = useRef(new Map<string, Notification>());

  useEffect(() => {
    if (!enabled || approvals === null || typeof Notification === "undefined") {
      active.current.clear();
      return;
    }
    const changes = alertChanges({
      pending: approvals,
      seen: seen.current,
      shown: new Set(shown.current.keys()),
      viewing,
      watching: watchingThisWindow(),
    });
    seen.current = changes.seen;
    active.current = new Set(approvals.map((approval) => approval.id));
    for (const id of changes.close) {
      shown.current.get(id)?.close();
      shown.current.delete(id);
    }
    if (Notification.permission !== "granted") return;
    for (const approval of changes.show) {
      void canShowDesktopAlert(approval).then((allowed) => {
        if (!allowed || !active.current.has(approval.id)) return;
        const path = approvalPath(approval.conversationId);
        const target = new URL(path, window.location.origin);
        if (watchingThisWindow() && target.pathname === window.location.pathname) return;
        const notification = new Notification(
          t(approval.kind === "question" ? "question.notice_one" : "push.approval.title"),
          {
            body: describe(approval),
            tag: approval.id,
          },
        );
        notification.onclick = () => {
          window.focus();
          navigate(path);
          notification.close();
        };
        notification.onclose = () => shown.current.delete(approval.id);
        shown.current.set(approval.id, notification);
      });
    }
  }, [enabled, approvals, viewing, describe, t, navigate]);

  useEffect(() => {
    const open = shown.current;
    const pending = active;
    return () => {
      pending.current.clear();
      for (const notification of open.values()) notification.close();
      open.clear();
    };
  }, []);
}
