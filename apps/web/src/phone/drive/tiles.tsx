import {
  BuildingsIcon,
  CheckIcon,
  FolderSimpleUserIcon,
  LockSimpleIcon,
  PushPinIcon,
  type Icon,
} from "@phosphor-icons/react";
import type { DriveItem } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { EntryIcon } from "../../screens/files/entry-view.tsx";
import { imageSource } from "../../screens/files/library-item.tsx";
import { FolderIcon } from "../../components/icons.tsx";
import type { PhoneFile } from "./files.ts";

export function FileTile({ file }: { file: Pick<PhoneFile, "category" | "local"> }) {
  const picture = file.local ? imageSource(file.local) : null;
  return (
    <span className="ph-file-tile" aria-hidden="true">
      {picture ? (
        <img src={picture} alt="" loading="lazy" draggable={false} />
      ) : (
        <EntryIcon category={file.category} size={22} />
      )}
    </span>
  );
}

function folderShape(folder: Pick<DriveItem, "teamFolder" | "readers">): Icon {
  if (folder.readers?.company) return BuildingsIcon;
  return folder.teamFolder ? FolderSimpleUserIcon : FolderIcon;
}

export function FolderTile({ folder }: { folder: Pick<DriveItem, "teamFolder" | "readers"> }) {
  const Shape = folderShape(folder);
  return (
    <span className="ph-file-tile ph-folder-tile" aria-hidden="true">
      <Shape size={22} weight="fill" />
    </span>
  );
}

export function PickMark({ on }: { on: boolean }) {
  return (
    <span className="ph-pick" data-on={on} aria-hidden="true">
      {on ? <CheckIcon size={14} weight="bold" /> : null}
    </span>
  );
}

function Mark({ icon: Shape, label }: { icon: Icon; label: MessageKey }) {
  const { t } = useI18n();
  return <Shape size={14} weight="fill" className="ph-faint" role="img" aria-label={t(label)} />;
}

export function ItemMarks({ item, pinned }: { item: DriveItem | null; pinned: boolean }) {
  return (
    <>
      {item?.held ? <Mark icon={LockSimpleIcon} label="drive.held.tag" /> : null}
      {item?.kind !== "folder" && item?.readers?.company ? (
        <Mark icon={BuildingsIcon} label="files.readers.company" />
      ) : null}
      {pinned ? <Mark icon={PushPinIcon} label="drive.recent.pinned" /> : null}
    </>
  );
}
