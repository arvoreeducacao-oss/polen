import { ArchiveIcon, ArrowCounterClockwiseIcon, TrashIcon } from "../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingRowsSkeleton } from "../../components/row-skeletons.tsx";

const archivedKey = ["conversations", "archived"] as const;

function ArchivedRow({ id, title, archivedAt }: { id: string; title: string; archivedAt: string }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const refresh = () => void client.invalidateQueries({ queryKey: ["conversations"] });
  const unarchive = useMutation({
    mutationFn: () => api.updateConversation(id, { archived: false }),
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: () => api.deleteConversation(id), onSuccess: refresh });
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(archivedAt));
  const busy = unarchive.isPending || remove.isPending;

  return (
    <div className="set-row">
      <div className="set-text">
        <Link to={`/c/${id}`} className="set-label archived-title">
          {title || t("chat.untitled")}
        </Link>
        <div className="set-hint">
          {unarchive.isError || remove.isError ? t("chat.archiveFailed") : t("data.archivedOn", { date: when })}
        </div>
      </div>
      <div className="set-control">
        {confirming ? (
          <>
            <button className="btn sm" onClick={() => setConfirming(false)} disabled={busy}>
              {t("common.cancel")}
            </button>
            <button className="btn sm danger" onClick={() => remove.mutate()} disabled={busy}>
              {t("data.archivedDeleteConfirm")}
            </button>
          </>
        ) : (
          <>
            <button className="btn sm" onClick={() => unarchive.mutate()} disabled={busy}>
              <ArrowCounterClockwiseIcon size={14} />
              {t("chat.unarchive")}
            </button>
            <button
              className="ib"
              aria-label={t("data.archivedDelete")}
              onClick={() => setConfirming(true)}
              disabled={busy}
            >
              <TrashIcon size={16} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function ArchivedChats() {
  const { t } = useI18n();
  const archived = useQuery({
    queryKey: archivedKey,
    queryFn: async () => (await api.conversations({ archived: true, limit: 200 })).conversations,
  });

  return (
    <section>
      <div className="settings-section">
        <h2 className="h2">{t("data.archivedTitle")}</h2>
      </div>
      {archived.isLoading ? (
        <div className="card set-list">
          <SettingRowsSkeleton rows={3} control="button" />
        </div>
      ) : archived.error || !archived.data ? (
        <ErrorState error={archived.error} onRetry={() => void archived.refetch()} />
      ) : archived.data.length === 0 ? (
        <EmptyState icon={<ArchiveIcon size={22} />} title={t("data.archivedEmpty")}>
          {t("data.archivedEmptyHelp")}
        </EmptyState>
      ) : (
        <div className="card set-list">
          {archived.data.map((conversation) => (
            <ArchivedRow
              key={conversation.id}
              id={conversation.id}
              title={conversation.title}
              archivedAt={conversation.archivedAt ?? conversation.updatedAt}
            />
          ))}
        </div>
      )}
    </section>
  );
}
