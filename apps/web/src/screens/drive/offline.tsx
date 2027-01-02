import { ArrowClockwiseIcon, CloudSlashIcon } from "../../components/icons.tsx";
import { Link } from "react-router";
import type { DriveItem, DriveMe } from "@polen/shared";
import { Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveOffline } from "./api.ts";
import { KindIcon, accessKey, kindLabel } from "./drive-list.tsx";

export function offlineViewer(item: DriveItem): DriveMe {
  return { id: item.access.owner && item.ownerId ? item.ownerId : "", email: "", name: null };
}

export function DriveOfflineHome({ onRetry }: { onRetry: () => void }) {
  const { t, plural, relativeTime } = useI18n();
  const copies = useDriveOffline(true);
  const days = copies.data?.days ?? null;
  const items = copies.data?.items ?? [];
  return (
    <>
      <div className="notice drive-offline-notice" role="status">
        <CloudSlashIcon size={18} aria-hidden="true" />
        <div className="drive-notice-text">
          <div className="nt">{t("drive.offline.title")}</div>
          <div className="nx">
            {copies.isLoading
              ? t("drive.offline.local")
              : days === null
                ? t("drive.offline.off")
                : plural("drive.offline.kept", days)}
          </div>
        </div>
        <button className="btn sm" onClick={onRetry}>
          <ArrowClockwiseIcon size={14} />
          {t("common.retry")}
        </button>
      </div>
      {copies.isLoading ? <Loading /> : null}
      {days !== null && !copies.isLoading ? (
        <>
          <div className="row drive-offline-head">
            <h2 className="h2">{t("drive.offline.recent")}</h2>
            <span className="tag">{t("drive.offline.readOnly")}</span>
          </div>
          {items.length === 0 ? (
            <p className="sub2">{t("drive.offline.none")}</p>
          ) : (
            <div className="drive-table" role="table">
              <div className="drive-row offline head" role="row">
                <span role="columnheader">{t("drive.column.name")}</span>
                <span role="columnheader" className="drive-col-modified">
                  {t("drive.offline.opened")}
                </span>
                <span role="columnheader" className="drive-col-access">
                  {t("drive.column.access")}
                </span>
              </div>
              {items.map(({ item, openedAt }) => {
                const kept = item.kind !== "folder";
                return (
                  <div key={item.id} className={`drive-row offline${kept ? "" : " unavailable"}`} role="row">
                    <span role="cell" className="drive-name">
                      <span className={`drive-kind ${item.kind}${item.teamFolder ? " team" : ""}`} aria-hidden="true">
                        <KindIcon item={item} />
                      </span>
                      {kept ? (
                        <Link to={`/drive/i/${item.id}`} className="drive-title" title={item.title}>
                          {item.title}
                        </Link>
                      ) : (
                        <span className="drive-title" title={item.title}>
                          {item.title}
                        </span>
                      )}
                      <span className="sr-only">{t(kindLabel[item.kind])}</span>
                    </span>
                    <span role="cell" className="drive-col-modified muted num">
                      {relativeTime(openedAt)}
                    </span>
                    <span role="cell" className="drive-col-access muted">
                      {kept ? t(accessKey(item)) : t("drive.offline.notKept")}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : null}
    </>
  );
}
