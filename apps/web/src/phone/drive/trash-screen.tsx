import { TrashIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { DriveItem, DriveTrash } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { driveApi, driveKeys, useDriveTrash } from "../../screens/drive/api.ts";
import { useDriveGate } from "../../screens/drive/drive-gate.tsx";
import { kindLabel } from "../../screens/drive/drive-list.tsx";
import { trashDaysLeft } from "../../screens/drive/trash-days.ts";
import { driveEntry } from "../../screens/files/my-files.ts";
import { useKeptScroll } from "../scroller.ts";
import { PhoneBlank } from "../states.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { ClosedDrive, DriveFailed, DriveOffline, DriveRoom, DriveSkeleton } from "./drive-parts.tsx";
import { ItemText } from "./item-row.tsx";
import { folderPath, foldersPath, minePath } from "./paths.ts";
import { FileTile, FolderTile } from "./tiles.tsx";

function placeOf(item: DriveItem): string {
  if (item.kind === "folder") return folderPath(item.id);
  return item.parentId ? folderPath(item.parentId) : minePath;
}

function TrashRow({ item, trashDays, meId }: { item: DriveItem; trashDays: number; meId: string }) {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const when = plural("drive.trash.left", trashDaysLeft(item.trashedAt ?? item.updatedAt, trashDays));
  const by = item.trashedBy;
  const byName = by ? (by.id === meId ? t("drive.owner.you") : by.name) : null;
  const restore = async () => {
    setBusy(true);
    try {
      const back = await driveApi.restoreFromTrash(item.id);
      feel("done");
      showToast({
        text: t(back.parentId ? "drive.trash.restoredFolder" : "drive.trash.restoredMine", { title: back.title }),
        action: { label: t("drive.trash.show"), run: () => void navigate(placeOf(back)) },
      });
      void client.invalidateQueries({ queryKey: driveKeys.all });
    } catch {
      feel("wrong");
      showToast({ text: t("drive.trash.restoreFailed", { title: item.title }) });
      setBusy(false);
    }
  };
  return (
    <li className="ph-led ph-file">
      <div className="ph-item">
        <ItemText
          tile={
            item.kind === "folder" ? (
              <FolderTile folder={item} />
            ) : (
              <FileTile file={{ category: driveEntry(item, null).category, local: null }} />
            )
          }
          title={item.title}
          kind={t(kindLabel[item.kind])}
          line={[
            t("phoneScreens.drive.gone", { when }),
            byName ? t("phoneScreens.drive.deletedBy", { name: byName }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      </div>
      <button
        type="button"
        className="ph-file-act"
        aria-label={t("drive.trash.restoreTitle", { title: item.title })}
        disabled={busy}
        onClick={() => void restore()}
      >
        {t("drive.trash.restore")}
      </button>
    </li>
  );
}

function TrashList({ trash, meId }: { trash: DriveTrash; meId: string }) {
  const { t } = useI18n();
  if (trash.items.length === 0)
    return (
      <PhoneBlank
        icon={<TrashIcon size={30} weight="bold" />}
        title={t("drive.trash.empty")}
        text={t("drive.trash.emptyHelp")}
      />
    );
  return (
    <ul className="ph-chats">
      {trash.items.map((item) => (
        <TrashRow key={item.id} item={item} trashDays={trash.trashDays} meId={meId} />
      ))}
    </ul>
  );
}

export function PhoneTrashScreen() {
  const { t, plural } = useI18n();
  const offline = useOffline();
  const gate = useDriveGate();
  const trash = useDriveTrash(gate.state === "ready");
  useKeptScroll("drive:trash", trash.data !== undefined);
  return (
    <DriveRoom
      title={t("drive.trash.title")}
      line={trash.data?.items.length ? plural("drive.trash.subtitle", trash.data.trashDays) : null}
      parent={foldersPath}
    >
      {offline ? (
        <DriveOffline />
      ) : gate.state === "loading" || trash.isLoading ? (
        <DriveSkeleton />
      ) : gate.state !== "ready" ? (
        <ClosedDrive gate={gate} />
      ) : trash.data ? (
        <TrashList trash={trash.data} meId={gate.me.id} />
      ) : (
        <DriveFailed error={trash.error} onRetry={() => trash.refetch()} />
      )}
    </DriveRoom>
  );
}
