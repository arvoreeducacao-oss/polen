import { ArrowCounterClockwiseIcon, TrashIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { DriveItem, DriveTrash } from "@polen/shared";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, driveKeys, useDriveStatus, useDriveTrash } from "./api.ts";
import { DriveGate } from "./drive-gate.tsx";
import { kindLabel } from "./drive-list.tsx";
import { PersonAvatar } from "../../components/person-avatar.tsx";
import { EntryIcon, FolderShape, NamedTableLoading } from "../files/entry-view.tsx";
import { driveEntry } from "../files/my-files.ts";
import { DrivePage } from "./drive-page.tsx";
import { trashDaysLeft } from "./trash-days.ts";
import { driveHomePath } from "../files/places.ts";

type TrashState =
  { kind: "idle" } | { kind: "moved"; ids: string[]; count: number } | { kind: "failed"; held: boolean };

export function useMoveToTrash(): { moveToTrash: (ids: string[]) => Promise<boolean>; notice: ReactNode } {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const [state, setState] = useState<TrashState>({ kind: "idle" });
  const refresh = () => void client.invalidateQueries({ queryKey: driveKeys.all });

  const moveToTrash = async (ids: string[]) => {
    try {
      const result = await driveApi.moveToTrash(ids);
      setState({ kind: "moved", ids, count: result.trashed });
      refresh();
      return true;
    } catch (error) {
      setState({ kind: "failed", held: error instanceof ApiError && error.code === "held" });
      return false;
    }
  };

  const undo = async (ids: string[]) => {
    setState({ kind: "idle" });
    await Promise.allSettled(ids.map((itemId) => driveApi.restoreFromTrash(itemId)));
    refresh();
  };

  const notice =
    state.kind === "failed" ? (
      <div className="notice error drive-notice" role="alert">
        {t(state.held ? "drive.trash.held" : "drive.trash.failed")}
      </div>
    ) : state.kind === "moved" ? (
      <div className="notice info drive-notice drive-notice-row" role="status">
        <span className="drive-notice-text">{plural("drive.trash.moved", state.count)}</span>
        <button className="btn sm" onClick={() => void undo(state.ids)}>
          {t("drive.trash.undo")}
        </button>
      </div>
    ) : null;

  return { moveToTrash, notice };
}

type Outcome = { kind: "restored"; item: DriveItem } | { kind: "failed"; title: string } | null;

function TrashList({ trash, meId }: { trash: DriveTrash; meId: string | null }) {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const [restoring, setRestoring] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);

  const restore = async (item: DriveItem) => {
    setRestoring(item.id);
    try {
      const back = await driveApi.restoreFromTrash(item.id);
      setOutcome({ kind: "restored", item: back });
      void client.invalidateQueries({ queryKey: driveKeys.all });
    } catch {
      setOutcome({ kind: "failed", title: item.title });
    } finally {
      setRestoring(null);
    }
  };

  const notice =
    outcome?.kind === "failed" ? (
      <div className="notice error drive-notice" role="alert">
        {t("drive.trash.restoreFailed", { title: outcome.title })}
      </div>
    ) : outcome?.kind === "restored" ? (
      <div className="notice info drive-notice drive-notice-row" role="status">
        <span className="drive-notice-text">
          {t(outcome.item.parentId ? "drive.trash.restoredFolder" : "drive.trash.restoredMine", {
            title: outcome.item.title,
          })}
        </span>
        <Link
          className="btn sm"
          to={
            outcome.item.kind === "folder"
              ? `/drive/f/${outcome.item.id}`
              : outcome.item.parentId
                ? `/drive/f/${outcome.item.parentId}`
                : driveHomePath
          }
        >
          {t("drive.trash.show")}
        </Link>
      </div>
    ) : null;

  if (trash.items.length === 0) {
    return (
      <>
        {notice}
        <EmptyState icon={<TrashIcon size={26} />} title={t("drive.trash.empty")}>
          <p className="sub2">{t("drive.trash.emptyHelp")}</p>
        </EmptyState>
      </>
    );
  }

  return (
    <>
      {notice}
      <div className="files-table files-trash" role="table">
        <div className="files-row head" role="row">
          <span role="columnheader" />
          <span role="columnheader">{t("files.column.name")}</span>
          <span role="columnheader" className="files-col-readers">
            {t("drive.trash.column.by")}
          </span>
          <span role="columnheader" className="files-col-modified">
            {t("drive.trash.column.left")}
          </span>
          <span role="columnheader" />
        </div>
        {trash.items.map((item) => {
          const days = trashDaysLeft(item.trashedAt ?? item.updatedAt, trash.trashDays);
          const left = plural("drive.trash.left", days);
          const by = item.trashedBy;
          const byName = by ? (by.id === meId ? t("drive.owner.you") : by.name) : null;
          return (
            <div key={item.id} className="files-row" role="row">
              <span role="cell" />
              <span role="cell" className="files-name">
                {item.kind === "folder" ? (
                  <span className="files-type folder" aria-hidden="true">
                    <FolderShape folder={item} />
                  </span>
                ) : (
                  <EntryIcon category={driveEntry(item, null).category} />
                )}
                <span className="files-title" title={item.title}>
                  {item.title}
                </span>
                <span className="sr-only">{t(kindLabel[item.kind])}</span>
              </span>
              <span role="cell" className="files-col-readers">
                {by && byName ? (
                  <span className="files-editor" title={byName}>
                    <PersonAvatar
                      seed={by.id}
                      name={byName}
                      picture={by.picture ?? null}
                      className="files-avatar files-editor-avatar"
                    />
                    <span className="files-editor-name">{byName}</span>
                  </span>
                ) : null}
              </span>
              <span role="cell" className="files-col-modified files-trash-when">
                <span className={`files-gone num${days <= 3 ? " soon" : ""}`}>{left}</span>
                <button
                  className="btn sm files-restore"
                  aria-label={t("drive.trash.restoreTitle", { title: item.title })}
                  disabled={restoring === item.id}
                  onClick={() => void restore(item)}
                >
                  <ArrowCounterClockwiseIcon size={14} weight="bold" />
                  {t("drive.trash.restore")}
                </button>
              </span>
              <span role="cell" />
            </div>
          );
        })}
      </div>
    </>
  );
}

const trashLoading = (
  <NamedTableLoading className="files-trash" personLabel="drive.trash.column.by" dateLabel="drive.trash.column.left" />
);

export function DriveTrashScreen() {
  const { t, plural } = useI18n();
  const status = useDriveStatus();
  const trash = useDriveTrash(status.data?.state === "ready");
  return (
    <DrivePage title={t("drive.trash.title")} actions={null}>
      {trash.data ? (
        <p className="sub2 drive-subtitle">{plural("drive.trash.subtitle", trash.data.trashDays)}</p>
      ) : null}
      <DriveGate loading={trashLoading}>
        {() => {
          if (trash.isLoading) return trashLoading;
          if (trash.error || !trash.data)
            return <ErrorState error={trash.error} onRetry={() => void trash.refetch()} />;
          return <TrashList trash={trash.data} meId={status.data?.state === "ready" ? status.data.person.id : null} />;
        }}
      </DriveGate>
    </DrivePage>
  );
}
