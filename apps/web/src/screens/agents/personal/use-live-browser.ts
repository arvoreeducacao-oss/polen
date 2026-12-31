import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AgentBrowserInput } from "@polen/shared";
import { api } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { keys } from "../../../lib/queries.ts";
import { agentBrowserApi, personalAgentKeys } from "./api.ts";

const frameMs = 700;

export function useBrowserFrame(conversationId: string, every: number = frameMs) {
  return useQuery({
    queryKey: personalAgentKeys.frame(conversationId),
    queryFn: () => agentBrowserApi.frame(conversationId),
    refetchInterval: every,
    retry: false,
  });
}

export function useBrowserInput(conversationId: string) {
  const client = useQueryClient();
  const [failed, setFailed] = useState(false);
  const send = async (input: AgentBrowserInput) => {
    try {
      await agentBrowserApi.input(conversationId, input);
      setFailed(false);
      await client.invalidateQueries({ queryKey: personalAgentKeys.frame(conversationId) });
    } catch {
      setFailed(true);
    }
  };
  return { send, failed };
}

export function useGiveBack(conversationId: string, onBack: () => void) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [givingBack, setGivingBack] = useState(false);
  const giveBack = async (): Promise<boolean> => {
    setGivingBack(true);
    try {
      const frame = client.getQueryData<{ url: string }>(personalAgentKeys.frame(conversationId));
      await agentBrowserApi.release(conversationId);
      await api
        .send(conversationId, { text: t("personalAgent.browser.giveBackMessage", { url: frame?.url ?? "" }) })
        .catch(() => undefined);
      onBack();
      await client.invalidateQueries({ queryKey: personalAgentKeys.all });
      await client.invalidateQueries({ queryKey: keys.conversation(conversationId) });
      return true;
    } catch {
      return false;
    } finally {
      setGivingBack(false);
    }
  };
  return { giveBack, givingBack };
}
