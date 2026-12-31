import {
  AppWindowIcon,
  ArrowBendUpRightIcon,
  BrowsersIcon,
  ChatCircleIcon,
  DotsThreeIcon,
  FileIcon,
  FolderSimpleIcon,
  FolderSimpleUserIcon,
  PencilSimpleIcon,
  SquaresFourIcon,
  TrashIcon,
  UsersIcon,
} from "@phosphor-icons/react";
import type { DriveItem, DriveItemKind, DriveMe } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { usePopover } from "../work/shared/hooks.ts";
import { Floating } from "../../components/floating.tsx";
import { itemRights } from "./item-rights.ts";
import { PinMenuRow, usePinActions } from "./pin-parts.tsx";

export const kindLabel: Record<DriveItemKind, MessageKey> = {
  folder: "drive.kind.folder",
  conversation: "drive.kind.conversation",
  artifact: "drive.kind.artifact",
  project: "drive.kind.project",
  file: "drive.kind.file",
  page: "drive.kind.page",
  screens: "drive.kind.screens",
};

export function KindIcon({ item }: { item: DriveItem }) {
  if (item.kind === "folder") {
    return item.teamFolder ? (
      <FolderSimpleUserIcon size={18} weight="fill" />
    ) : (
      <FolderSimpleIcon size={18} weight="fill" />
    );
  }
  if (item.kind === "conversation") return <ChatCircleIcon size={16} />;
  if (item.kind === "artifact") return <AppWindowIcon size={16} />;
  if (item.kind === "project") return <FolderSimpleIcon size={16} />;
  if (item.kind === "page") return <BrowsersIcon size={16} />;
  if (item.kind === "screens") return <SquaresFourIcon size={16} />;
  return <FileIcon size={16} />;
}

export function accessKey(item: DriveItem): MessageKey {
  if (item.access.owner) return "drive.access.owner";
  if (item.kind === "conversation") return "drive.item.role.readOnly";
  if (item.access.role === "editor") return "drive.access.editor";
  if (item.access.role === "commenter") return "drive.access.commenter";
  return "drive.access.viewer";
}

export function ownerLabel(item: DriveItem, me: DriveMe, t: (key: MessageKey) => string): string {
  if (item.teamFolder) return t("drive.owner.company");
  if (item.ownerId === me.id) return t("drive.owner.you");
  return item.ownerName ?? t("drive.owner.someone");
}

export function RowActions({
  item,
  onRename,
  onShare,
  onTrash,
  onMove,
}: {
  item: DriveItem;
  onRename: (item: DriveItem) => void;
  onShare: (item: DriveItem) => void;
  onTrash: (item: DriveItem) => void;
  onMove?: (item: DriveItem) => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const { share: canShare, trash: canTrash, rename: canRename, move, pin } = itemRights(item);
  const canMove = onMove !== undefined && move;
  const pins = usePinActions();
  const canPin = pin && pins.ready;
  if (!canRename && !canPin) return <span>{pins.toast}</span>;
  return (
    <div className="pop-anchor" ref={ref}>
      {pins.toast}
      <button
        className="ib"
        aria-label={t("drive.more", { title: item.title })}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <DotsThreeIcon size={18} />
      </button>
      {open ? (
        <Floating
          anchor={ref}
          side="bottom"
          align="end"
          className="pop artifact-menu"
          role="menu"
          style={{ width: 200, padding: 6 }}
        >
          {canPin ? (
            <PinMenuRow target={{ itemId: item.id, title: item.title }} actions={pins} onDone={() => setOpen(false)} />
          ) : null}
          {canRename ? (
            <button
              className="menu-row"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onRename(item);
              }}
            >
              <PencilSimpleIcon size={15} className="menu-icon" />
              {t("drive.rename")}
            </button>
          ) : null}
          {canMove ? (
            <button
              className="menu-row"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onMove?.(item);
              }}
            >
              <ArrowBendUpRightIcon size={15} className="menu-icon" />
              {t("drive.moveTo.menu")}
            </button>
          ) : null}
          {canShare ? (
            <button
              className="menu-row"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onShare(item);
              }}
            >
              <UsersIcon size={15} className="menu-icon" />
              {t("drive.share.button")}
            </button>
          ) : null}
          {canTrash ? (
            <button
              className="menu-row"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onTrash(item);
              }}
            >
              <TrashIcon size={15} className="menu-icon" />
              {t("drive.trash.move")}
            </button>
          ) : null}
        </Floating>
      ) : null}
    </div>
  );
}
