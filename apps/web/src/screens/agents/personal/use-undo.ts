import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AgentDone } from "@polen/shared";
import { ApiError, api } from "../../../lib/api.ts";
import { rememberSentMessages } from "../../../lib/conversation-stream.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { personalAgentApi, personalAgentKeys } from "./api.ts";
import { isBusyError } from "./use-agent-thread.tsx";

export function useUndo(): { undo: (entry: AgentDone) => Promise<boolean>; error: string | null } {
  const { t } = useI18n();
  const client = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const undo = async (entry: AgentDone) => {
    setError(null);
    try {
      await personalAgentApi.undo(entry.id);
      if (entry.kind === "action") {
        const sent = await api.send(entry.conversationId, {
          text: t("personalAgent.undoRequest", { text: entry.text }),
        });
        rememberSentMessages(client, entry.conversationId, sent);
      }
      return true;
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.code === "note_changed_since"
          ? t("personalAgent.undoChangedSince")
          : isBusyError(failure)
            ? t("personalAgent.undoBusy")
            : t("personalAgent.error.unknown"),
      );
      return false;
    } finally {
      void client.invalidateQueries({ queryKey: personalAgentKeys.all });
    }
  };
  return { undo, error };
}
