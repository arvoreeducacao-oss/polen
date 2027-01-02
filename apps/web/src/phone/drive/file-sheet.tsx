import {
  ArrowSquareOutIcon,
  DownloadSimpleIcon,
  FolderSimpleDashedIcon,
  HardDrivesIcon,
  LinkIcon,
  PencilSimpleIcon,
  PushPinIcon,
  PushPinSlashIcon,
  TrashIcon,
  UsersIcon,
  type Icon,
} from "@phosphor-icons/react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router";
import type { DriveItem } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveItem } from "../../screens/drive/api.ts";
import { itemRights } from "../../screens/drive/item-rights.ts";
import { entryTypeLabel } from "../../screens/files/entry-view.tsx";
import { videoDownloads } from "../../screens/work/editable/video/downloads.ts";
import { GiveRow } from "../file/give-list.tsx";
import type { Giving } from "../file/use-giving.ts";
import { ChatIcon, FolderIcon } from "../../components/icons.tsx";
import { PageFailure } from "../page-parts.tsx";
import { OpenRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import type { DriveStep } from "./drive-actions.tsx";
import type { PhoneFile } from "./files.ts";
import { driveOriginal, givesOriginals, localOriginal } from "./originals.ts";
import { FileTile } from "./tiles.tsx";

function originalOf(file: PhoneFile, item: DriveItem | null): Giving | null {
  const { local } = file;
  if (item?.kind === "file") return { id: "original", way: "file", make: () => driveOriginal(item) };
  if (!file.itemId && local?.type === "file") return { id: "original", way: "file", make: () => localOriginal(local) };
  return null;
}

export type FileSheetActions = {
  pinned: boolean;
  canPin: boolean;
  onPin: (pin: boolean) => void;
  onCopyLink: (item: Pick<DriveItem, "id" | "kind">) => void;
  onStep: (step: DriveStep) => void;
  onTrash: (item: DriveItem) => void;
};

export function FileSheet({
  file,
  pinned,
  canPin,
  onPin,
  onCopyLink,
  onStep,
  onTrash,
  onClose,
}: FileSheetActions & { file: PhoneFile; onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { itemId, local } = file;
  const fetched = useDriveItem(itemId && !file.item ? itemId : undefined);
  const item = file.item ?? fetched.data ?? null;
  const parent = useDriveItem(item?.parentId ?? undefined).data;
  const rights = item ? itemRights(item) : null;
  const waiting = itemId !== null && !item && !fetched.isError;
  const original = originalOf(file, item);
  const gives = original !== null && givesOriginals();
  const isVideo = !itemId && local?.type === "artifact" && local.artifact.kind === "video";
  const go = (to: string) => {
    flushSync(onClose);
    void navigate(to);
  };
  const act = (icon: Icon, label: string, onOpen: () => void, danger = false) => (
    <OpenRow icon={icon} label={label} acts danger={danger} onOpen={onOpen} />
  );
  return (
    <Sheet title={file.title} sub={t(entryTypeLabel(file.category))} lead={<FileTile file={file} />} onClose={onClose}>
      {(close) => {
        const then = (run: () => void) => () => {
          close();
          run();
        };
        return (
          <div className="ph-sheet-rows" aria-busy={waiting}>
            {act(ArrowSquareOutIcon, t("files.open"), () => go(file.href))}
            {local?.chat ? act(ChatIcon, t("files.openChat"), () => go(`/c/${local.chat?.id}`)) : null}
            {item && rights?.share
              ? act(UsersIcon, t("drive.share.button"), () => onStep({ kind: "share", item }))
              : null}
            {itemId
              ? act(
                  LinkIcon,
                  t("drive.share.copyLink"),
                  then(() => onCopyLink({ id: itemId, kind: item?.kind ?? "file" })),
                )
              : null}
            {itemId && canPin && (rights?.pin ?? true)
              ? act(
                  pinned ? PushPinSlashIcon : PushPinIcon,
                  t(pinned ? "phoneScreens.drive.unpin" : "phoneScreens.drive.pin"),
                  then(() => onPin(!pinned)),
                )
              : null}
            {item && rights?.rename
              ? act(PencilSimpleIcon, t("drive.rename"), () => onStep({ kind: "rename", item }))
              : null}
            {item && rights?.move ? (
              <OpenRow
                icon={FolderIcon}
                label={t("drive.moveTo.menu")}
                value={parent?.title ?? (item.parentId === null ? t("files.place.mine") : null)}
                onOpen={() => onStep({ kind: "move", items: [item] })}
              />
            ) : null}
            {!itemId && local ? (
              <>
                {canPin ? (
                  <OpenRow
                    icon={HardDrivesIcon}
                    label={t("files.saveToDrive")}
                    onOpen={() => onStep({ kind: "save", local })}
                  />
                ) : null}
                <OpenRow
                  icon={FolderSimpleDashedIcon}
                  label={t("phoneScreens.drive.toProject")}
                  onOpen={() => onStep({ kind: "project", local })}
                />
              </>
            ) : null}
            {original && gives ? <GiveRow choice={original} onDone={close} /> : null}
            {isVideo && local
              ? act(DownloadSimpleIcon, t("files.download"), () => {
                  videoDownloads.whenShown(local.id, "mp4");
                  go(file.href);
                })
              : null}
            {waiting ? (
              <div className="ph-rows-waiting" role="status">
                <span className="sr-only">{t("common.loading")}</span>
                {[148, 176, 132].map((width) => (
                  <span key={width} className="skeleton" style={{ width }} />
                ))}
              </div>
            ) : null}
            {fetched.isError ? (
              <PageFailure text={t("phoneScreens.drive.moreFailed")} onRetry={() => void fetched.refetch()} />
            ) : null}
            {item && rights?.trash
              ? act(
                  TrashIcon,
                  t("drive.trash.move"),
                  then(() => onTrash(item)),
                  true,
                )
              : null}
            {!itemId && local?.type === "artifact"
              ? act(TrashIcon, t("files.delete"), () => onStep({ kind: "delete", local }), true)
              : null}
          </div>
        );
      }}
    </Sheet>
  );
}
