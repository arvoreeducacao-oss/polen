import { FolderPlusIcon, FoldersIcon, MagnifyingGlassIcon, TrashIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { DriveItem } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { useDriveTrash } from "../../screens/drive/api.ts";
import { useKeptScroll } from "../scroller.ts";
import { feel } from "../touch.ts";
import { AddToDrive } from "./add-to-drive.tsx";
import { useDriveActions } from "./drive-actions.tsx";
import {
  ClosedDrive,
  DriveFailed,
  DriveOffline,
  DriveRoom,
  DriveSection,
  DriveSkeleton,
  useFolderMenu,
} from "./drive-parts.tsx";
import { FileRows, FolderRows } from "./file-list.tsx";
import { ItemRow } from "./item-row.tsx";
import { findPath, minePath, trashPath } from "./paths.ts";
import { useDriveFiles, type DriveFiles } from "./use-drive-files.ts";

function PlaceTile({ children }: { children: ReactNode }) {
  return (
    <span className="ph-file-tile ph-folder-tile" aria-hidden="true">
      {children}
    </span>
  );
}

function Folders({ files }: { files: DriveFiles }) {
  const { t, plural } = useI18n();
  const actions = useDriveActions();
  const folderMenu = useFolderMenu(actions);
  const trash = useDriveTrash().data?.items.length ?? 0;
  const { mine, team, shared } = files.folders;
  const section = (id: string, title: string, folders: DriveItem[]) =>
    folders.length > 0 ? (
      <DriveSection id={id} title={title}>
        <ul className="ph-chats">
          <FolderRows folders={folders} onHold={folderMenu.hold} />
        </ul>
      </DriveSection>
    ) : null;
  return (
    <>
      {files.pins.length > 0 ? (
        <DriveSection id="pins" title={t("phoneScreens.drive.pins")}>
          <ul className="ph-chats">
            <FileRows files={files.pins} about="place" actions={actions} />
          </ul>
        </DriveSection>
      ) : null}
      {section("teams", t("phoneScreens.drive.teams"), team)}
      <DriveSection id="mine" title={t("files.place.mine")}>
        <ul className="ph-chats">
          <FolderRows folders={mine} onHold={folderMenu.hold} />
          <ItemRow
            tile={
              <PlaceTile>
                <FoldersIcon size={22} weight="fill" />
              </PlaceTile>
            }
            title={t("drive.pick.root")}
            line={plural("files.folder.items", files.mine.length)}
            to={minePath}
          />
        </ul>
      </DriveSection>
      {section("shared", t("drive.save.sharedWithMe"), shared)}
      <ul className="ph-chats ph-drive-last">
        <ItemRow
          tile={
            <PlaceTile>
              <TrashIcon size={22} weight="fill" />
            </PlaceTile>
          }
          title={t("drive.trash.title")}
          line={plural("phoneScreens.drive.items", trash)}
          to={trashPath}
        />
      </ul>
      {folderMenu.menu}
      {actions.sheets}
    </>
  );
}

export function PhoneFoldersScreen() {
  const { t } = useI18n();
  const offline = useOffline();
  const files = useDriveFiles();
  useKeptScroll("drive:folders", !files.loading && !files.error);
  return (
    <DriveRoom
      title={t("files.folders")}
      actions={
        files.gate.state === "ready" && !offline ? (
          <div className="ph-room-duo ph-glass">
            <Link to={findPath()} aria-label={t("phoneScreens.drive.search")} onClick={() => feel("tap")}>
              <MagnifyingGlassIcon size={22} weight="bold" aria-hidden="true" />
            </Link>
            <AddToDrive parentId={null} saves sends={false} teams={files.canCreateTeam} icon={FolderPlusIcon} />
          </div>
        ) : null
      }
    >
      {offline ? (
        <DriveOffline />
      ) : files.loading ? (
        <DriveSkeleton />
      ) : files.gate.state !== "ready" ? (
        <ClosedDrive gate={files.gate} />
      ) : files.error ? (
        <DriveFailed error={files.error} onRetry={files.retry} />
      ) : (
        <Folders files={files} />
      )}
    </DriveRoom>
  );
}
