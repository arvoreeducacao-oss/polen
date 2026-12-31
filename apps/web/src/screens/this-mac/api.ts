import { useQuery } from "@tanstack/react-query";
import type { ExecutorDesktop, ExecutorFolder, ExecutorLogEntry, ExecutorStatus } from "@polen/shared";
import { api, request } from "../../lib/api.ts";
import { keys } from "../../lib/queries.ts";

export const thisMacKeys = {
  status: ["this-mac", "status"] as const,
  folders: ["this-mac", "folders"] as const,
  log: ["this-mac", "log"] as const,
  macs: ["macs"] as const,
};

export const thisMacApi = {
  status: () => request<{ executor: ExecutorStatus }>("/api/executor"),
  setEnabled: (enabled: boolean) =>
    request<{ executor: ExecutorStatus }>("/api/executor", { method: "PUT", body: JSON.stringify({ enabled }) }),
  folders: () => request<{ folders: ExecutorFolder[] }>("/api/executor/folders"),
  addFolder: (path: string) =>
    request<{ folder: ExecutorFolder }>("/api/executor/folders", { method: "POST", body: JSON.stringify({ path }) }),
  removeFolder: (id: string) => request<{ ok: true }>(`/api/executor/folders/${id}`, { method: "DELETE" }),
  log: () => request<{ entries: ExecutorLogEntry[] }>("/api/executor/log?limit=20"),
  macs: () => request<{ desktops: ExecutorDesktop[] }>("/api/executor/desktops"),
  bringHistory: (deviceId: string) =>
    request<{ imported: { conversations: number; records: number; files: number } }>(
      `/api/executor/desktops/${deviceId}/history`,
      { method: "POST" },
    ),
};

export function useMacs(wanted = true) {
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const server = me.data?.mode === "server";
  return useQuery({
    queryKey: thisMacKeys.macs,
    queryFn: async () => (await thisMacApi.macs()).desktops,
    enabled: server && wanted,
    refetchInterval: 15_000,
  });
}
