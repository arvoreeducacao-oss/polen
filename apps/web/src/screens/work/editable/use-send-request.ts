import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { api } from "../../../lib/api.ts";
import { rememberSentMessages } from "../../../lib/conversation-stream.ts";
import { flushEdits } from "./editing-store.ts";

export function useSendRequest(): (conversationId: string, text: string) => Promise<void> {
  const client = useQueryClient();
  return useCallback(
    async (conversationId, text) => {
      await flushEdits(conversationId);
      rememberSentMessages(client, conversationId, await api.send(conversationId, { text }));
    },
    [client],
  );
}
