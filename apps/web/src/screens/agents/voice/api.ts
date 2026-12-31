import { useQuery } from "@tanstack/react-query";
import type { AgentVoiceStatus } from "@polen/shared";
import { request } from "../../../lib/api.ts";

export const agentVoiceKey = ["agent-voice"] as const;

export const agentVoiceApi = {
  status: () => request<{ voice: AgentVoiceStatus }>("/api/agent/voice"),
  setEnabled: (enabled: boolean) =>
    request<{ voice: AgentVoiceStatus }>("/api/agent/voice", { method: "PATCH", body: JSON.stringify({ enabled }) }),
};

export function useAgentVoice() {
  return useQuery({ queryKey: agentVoiceKey, queryFn: agentVoiceApi.status });
}
