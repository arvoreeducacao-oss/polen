import { ArchiveIcon, ArrowCounterClockwiseIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";

export function useArchive(conversationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (archived: boolean) => api.updateConversation(conversationId, { archived }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["conversations"] });
      void client.invalidateQueries({ queryKey: keys.conversation(conversationId) });
    },
  });
}

export function ArchiveButton({ conversationId }: { conversationId: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const archive = useArchive(conversationId);
  const run = () => archive.mutate(true, { onSuccess: () => navigate("/") });
  const label = archive.isError ? t("chat.archiveFailed") : t("chat.archive");
  return (
    <button className="btn sm" aria-label={label} title={label} onClick={run} disabled={archive.isPending}>
      <ArchiveIcon size={15} />
      <span className="top-label">{label}</span>
    </button>
  );
}

export function ArchivedNotice({ conversationId }: { conversationId: string }) {
  const { t } = useI18n();
  const unarchive = useArchive(conversationId);
  return (
    <div className="col" style={{ paddingTop: 10 }}>
      <div className="notice info" role="status">
        <ArchiveIcon size={18} />
        <div className="nx" style={{ fontSize: 13, flex: 1 }}>
          {unarchive.isError ? t("chat.archiveFailed") : t("chat.archivedBanner")}
        </div>
        <button className="btn sm" onClick={() => unarchive.mutate(false)} disabled={unarchive.isPending}>
          <ArrowCounterClockwiseIcon size={15} />
          {t("chat.unarchive")}
        </button>
      </div>
    </div>
  );
}
