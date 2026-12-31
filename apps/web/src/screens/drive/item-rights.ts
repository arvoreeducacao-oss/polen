import { canDo, type DriveItem } from "@polen/shared";

export type ItemRights = { share: boolean; rename: boolean; move: boolean; trash: boolean; pin: boolean };

export function itemRights(item: DriveItem): ItemRights {
  const share = canDo(item.access, "share", item.kind);
  const move = canDo(item.access, "move", item.kind);
  return {
    share,
    rename: move || share,
    move: move && !item.teamFolder && !item.held,
    trash: canDo(item.access, "delete", item.kind) && !item.held,
    pin: item.kind !== "folder" && !item.trashedAt && !item.offlineCopyOf,
  };
}
