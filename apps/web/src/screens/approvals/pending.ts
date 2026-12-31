import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import type { Approval } from "@polen/shared";
import { pendingApprovals } from "../../components/approval-card.tsx";
import { api } from "../../lib/api.ts";
import { keys } from "../../lib/queries.ts";
import { closeAnsweredNotifications } from "./push-switch.tsx";

export const pendingApprovalsKey = ["approvals", "pending"] as const;

export function usePendingApprovals(refetchInterval = 10_000, refetchIntervalInBackground = false) {
  return useQuery({
    queryKey: pendingApprovalsKey,
    queryFn: async () => (await api.pendingApprovals()).approvals,
    refetchInterval,
    refetchIntervalInBackground,
  });
}

export function useWaitingConversationIds(): Set<string> {
  const pending = usePendingApprovals();
  return useMemo(
    () => new Set(pendingApprovals(pending.data ?? [], [], new Set()).map((approval) => approval.conversationId)),
    [pending.data],
  );
}

export function useConversationApprovals(conversationId: string): Approval[] {
  const pending = usePendingApprovals(3000);
  return useMemo(
    () =>
      pendingApprovals(pending.data ?? [], [], new Set()).filter(
        (approval) => approval.conversationId === conversationId,
      ),
    [pending.data, conversationId],
  );
}

export function useRelayedApprovals(enabled = true, refetchInterval = 3000) {
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const server = me.data?.mode === "server";
  const relayed = useQuery({
    queryKey: ["approvals", "desktops"],
    queryFn: async () => (await api.relayApprovals()).desktops,
    enabled: server && enabled,
    refetchInterval,
  });
  return { me, server, relayed };
}

export function useCloseAnsweredNotifications(ready: boolean, waitingIds: readonly string[]): void {
  const joined = waitingIds.join(",");
  useEffect(() => {
    if (ready) void closeAnsweredNotifications(joined ? joined.split(",") : []);
  }, [ready, joined]);
}
