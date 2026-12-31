import { useQuery } from "@tanstack/react-query";
import type { CodeSession } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { codeApi, codeKeys } from "./api.ts";

export type ConversationFolder = { name: string; missing: boolean };

export function sessionFolderName(
  session: Pick<CodeSession, "scratch" | "folderName">,
  t: (key: MessageKey) => string,
): string {
  return session.scratch ? t("code.scratch.folderName") : session.folderName;
}

export function useConversationFolders(): Map<string, ConversationFolder> {
  const { t } = useI18n();
  const sessions = useQuery({ queryKey: codeKeys.sessions, queryFn: codeApi.sessions, staleTime: 30_000 });
  return new Map(
    (sessions.data?.sessions ?? []).map((session) => [
      session.id,
      { name: sessionFolderName(session, t), missing: session.folderMissing },
    ]),
  );
}
