import { Navigate } from "react-router";
import { pendingApprovals } from "../../components/approval-card.tsx";
import { ShellSkeleton } from "../../components/states.tsx";
import { usePendingApprovals, useRelayedApprovals } from "./pending.ts";

export function ApprovalsRedirect() {
  const pending = usePendingApprovals();
  const { me, server, relayed } = useRelayedApprovals();
  if (pending.isLoading || me.isLoading || (server && relayed.isLoading)) return <ShellSkeleton />;
  const local = pendingApprovals(pending.data ?? [], [], new Set());
  const newest = local.at(-1);
  if (newest) return <Navigate to={`/c/${newest.conversationId}#approval`} replace />;
  const fromDesktops = (relayed.data ?? []).some((desktop) => desktop.approvals.length > 0);
  return <Navigate to={fromDesktops ? "/settings/devices" : "/"} replace />;
}
