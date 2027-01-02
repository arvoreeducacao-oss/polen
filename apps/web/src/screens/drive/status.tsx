import { CaretDownIcon } from "@phosphor-icons/react";
import { WarningCircleIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  canDo,
  driveStatuses,
  statusRank,
  type DriveItem,
  type DriveItemStatus,
  type DriveMe,
  type DriveStatusChange,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SelectMenu } from "../../components/select-menu.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, driveKeys, useDriveItemStatus } from "./api.ts";

type Translate = ReturnType<typeof useI18n>["t"];

export const statusName: Record<DriveItemStatus, MessageKey> = {
  draft: "drive.status.draft",
  "in-review": "drive.status.inReview",
  decided: "drive.status.decided",
  delivered: "drive.status.delivered",
  closed: "drive.status.closed",
};

export function StatusPill({ status, label }: { status: DriveItemStatus; label?: string }) {
  const { t } = useI18n();
  return (
    <span className={`tag drive-status ${status}`} title={label && label !== status ? label : undefined}>
      {t(statusName[status])}
    </span>
  );
}

export function canSetStatus(item: DriveItem): boolean {
  return Boolean(item.status) && !item.offlineCopyOf && canDo(item.access, "write", item.kind);
}

export function useStatusChange(item: DriveItem) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const current = item.status;
  const choose = async (next: DriveItemStatus): Promise<boolean> => {
    if (!current || next === current) return true;
    setBusy(true);
    setFailed(false);
    try {
      const result = await driveApi.setItemStatus(item.id, next, statusRank(next) < statusRank(current));
      client.setQueryData(driveKeys.item(item.id), result.item);
      void client.invalidateQueries({ queryKey: driveKeys.itemStatus(item.id) });
      void client.invalidateQueries({ queryKey: ["drive", "list"] });
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { choose, busy, failed };
}

export function statusChangeLine(change: DriveStatusChange, me: DriveMe, t: Translate): string {
  const mine = change.by?.id === me.id;
  if (mine) return t(change.reopened ? "drive.status.reopenedByYou" : "drive.status.movedByYou");
  const who = change.by ? (change.by.name ?? change.by.email) : t("drive.owner.someone");
  return t(change.reopened ? "drive.status.reopenedBy" : "drive.status.movedBy", { who });
}

export function StatusControl({ item }: { item: DriveItem }) {
  const { t } = useI18n();
  const { choose, busy, failed } = useStatusChange(item);
  const current = item.status;
  if (!current) return null;
  if (!canSetStatus(item)) return <StatusPill status={current} label={item.statusLabel} />;
  return (
    <span className="drive-status-control">
      <SelectMenu
        className={`tag drive-status ${current} drive-status-trigger`}
        label={t("drive.status.change")}
        value={current}
        disabled={busy}
        groups={[
          {
            options: driveStatuses.map((status) => ({
              value: status,
              label:
                statusRank(status) < statusRank(current)
                  ? t("drive.status.reopenAs", { status: t(statusName[status]) })
                  : t(statusName[status]),
            })),
          },
        ]}
        onChange={(next) => void choose(next)}
        renderTrigger={() => (
          <>
            <span title={item.statusLabel && item.statusLabel !== current ? item.statusLabel : undefined}>
              {t(statusName[current])}
            </span>
            <CaretDownIcon size={10} aria-hidden="true" />
          </>
        )}
      />
      {failed ? (
        <span className="help err drive-status-failed" role="alert">
          <WarningCircleIcon size={14} />
          {t("drive.status.changeFailed")}
        </span>
      ) : null}
    </span>
  );
}

export function StatusHistory({ item, me }: { item: DriveItem; me: DriveMe }) {
  const { t, relativeTime } = useI18n();
  const history = useDriveItemStatus(item.id, Boolean(item.status) && !item.offlineCopyOf);
  if (!item.status || item.offlineCopyOf) return null;
  return (
    <section className="drive-status-history" aria-label={t("drive.status.history")}>
      <h3 className="drive-about-head">{t("drive.status.history")}</h3>
      {history.isLoading ? (
        <p className="sub2">{t("drive.status.loading")}</p>
      ) : history.error || !history.data ? (
        <p className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("drive.status.historyFailed")}
        </p>
      ) : (
        <ol className="drive-status-list">
          {history.data.history.map((change) => (
            <li key={`${change.at}-${change.label}`}>
              <StatusPill status={change.status} label={change.label} />
              <span className="sub2">
                {statusChangeLine(change, me, t)} · {relativeTime(change.at)}
              </span>
              {change.label !== change.status ? <span className="sub2 drive-status-suffix">{change.label}</span> : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
