import { driveStatuses, statusRank, type DriveItem, type DriveMe } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveItemStatus } from "../../screens/drive/api.ts";
import { canSetStatus, statusChangeLine, statusName, useStatusChange } from "../../screens/drive/status.tsx";
import { PageFailure } from "../page-parts.tsx";
import { ChoiceRow } from "../rows.tsx";
import { PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { StatusMark } from "./item-by.tsx";

function History({ item, me }: { item: DriveItem; me: DriveMe }) {
  const { t, relativeTime } = useI18n();
  const history = useDriveItemStatus(item.id, true);
  if (history.isPending) return <PhoneListSkeleton label={t("drive.status.loading")} count={2} />;
  if (history.isError)
    return <PageFailure text={t("drive.status.historyFailed")} onRetry={() => void history.refetch()} />;
  return (
    <ol className="ph-state-history">
      {history.data.history.map((change) => (
        <li key={`${change.at}-${change.label}`}>
          <StatusMark status={change.status} />
          <span className="ph-item-line">
            {[
              change.label === change.status ? null : change.label,
              statusChangeLine(change, me, t),
              relativeTime(change.at),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function StatusPage({ item, me }: { item: DriveItem; me: DriveMe }) {
  const { t } = useI18n();
  const { choose, busy, failed } = useStatusChange(item);
  const current = item.status;
  if (!current) return null;
  return (
    <>
      {canSetStatus(item) ? (
        <div className="ph-states" role="radiogroup" aria-label={t("drive.status.change")} aria-busy={busy}>
          {driveStatuses.map((status) => (
            <ChoiceRow
              key={status}
              lead={<span className={`ph-state-dot ${status}`} aria-hidden="true" />}
              label={
                statusRank(status) < statusRank(current)
                  ? t("drive.status.reopenAs", { status: t(statusName[status]) })
                  : t(statusName[status])
              }
              chosen={status === current}
              disabled={busy}
              onPick={() => {
                if (status !== current) void choose(status).then((changed) => feel(changed ? "done" : "wrong"));
              }}
            />
          ))}
        </div>
      ) : null}
      {failed ? (
        <p className="ph-error" role="alert">
          {t("drive.status.changeFailed")}
        </p>
      ) : null}
      <h3 className="ph-page-group">{t("drive.status.history")}</h3>
      <History item={item} me={me} />
    </>
  );
}
