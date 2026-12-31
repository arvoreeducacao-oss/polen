import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { WebSession } from "@polen/shared";
import { api } from "../../lib/api.ts";
import { clearOfflineCopies } from "../../lib/offline-store.ts";

export const sessionsKey = ["gateway-sessions"] as const;

export async function leaveThisDevice(): Promise<void> {
  await clearOfflineCopies();
  window.location.assign("/");
}

export function useSessions(enabled = true) {
  return useQuery({ queryKey: sessionsKey, queryFn: api.sessions, enabled });
}

export function useEndSession(session: WebSession) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const end = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api.endSession(session.id);
      if (session.current) {
        await leaveThisDevice();
        return;
      }
      await client.invalidateQueries({ queryKey: sessionsKey });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return { end, busy, failed };
}
