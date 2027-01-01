import { MagnifyingGlassIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { Link } from "react-router";
import type { DriveItem } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { folderLine } from "../../screens/files/folder-line.ts";
import { heldRowOf, type HeldRow } from "../item-menu.tsx";
import { PhoneTop } from "../phone-top.tsx";
import { PullToRefresh } from "../pull-to-refresh.tsx";
import { useRowTouch } from "../row-touch.ts";
import { useKeptScroll } from "../scroller.ts";
import { PhoneBlank } from "../states.tsx";
import { feel } from "../touch.ts";
import { AddToDrive } from "./add-to-drive.tsx";
import { useDriveActions } from "./drive-actions.tsx";
import {
  ChatFilesNote,
  DriveFailed,
  DriveOffline,
  DriveSection,
  DriveSkeleton,
  useFolderMenu,
} from "./drive-parts.tsx";
import { FileRows, FolderRows } from "./file-list.tsx";
import { findPath, folderPath, foldersPath, recentPath, sharedPath } from "./paths.ts";
import { SendingRows } from "./sending-rows.tsx";
import { FolderTile } from "./tiles.tsx";
import { useDriveFiles, type DriveFiles } from "./use-drive-files.ts";

const shownAtFirst = 4;

function FolderCard({ folder, onHold }: { folder: DriveItem; onHold: (folder: DriveItem, row: HeldRow) => void }) {
  const words = useI18n();
  const touch = useRowTouch({ onHold: (card) => onHold(folder, heldRowOf(card)) });
  const line = folderLine(folder, words);
  return (
    <li {...touch}>
      <Link className="ph-folder-card" to={folderPath(folder.id)} draggable={false} onClick={() => feel("tap")}>
        <FolderTile folder={folder} />
        <span className="ph-grow">
          <span className="ph-item-title ph-cut">{folder.title}</span>
          {line ? <span className="ph-item-line ph-cut">{line}</span> : null}
        </span>
      </Link>
    </li>
  );
}

function DriveNotice({ files }: { files: DriveFiles }) {
  const { t } = useI18n();
  const { state } = files.gate;
  if (state !== "unreachable" && state !== "device_revoked") return null;
  return (
    <div className="ph-notice" role="status">
      <WarningCircleIcon size={20} weight="bold" aria-hidden="true" />
      <span className="ph-grow">
        {t(state === "unreachable" ? "drive.unreachable.title" : "phoneScreens.drive.revoked")}
      </span>
      {state === "unreachable" ? (
        <button type="button" className="ph-section-go" onClick={() => void files.gate.retry()}>
          {t("common.retry")}
        </button>
      ) : null}
    </div>
  );
}

function NothingYet() {
  const { t } = useI18n();
  return (
    <PhoneBlank title={t("files.empty")} text={t("files.emptyHelp")}>
      <Link className="ph-bt go" to="/" onClick={() => feel("tap")}>
        {t("files.startChat")}
      </Link>
    </PhoneBlank>
  );
}

function Lists({ files }: { files: DriveFiles }) {
  const { t } = useI18n();
  const actions = useDriveActions();
  const folderMenu = useFolderMenu(actions);
  const ready = files.gate.state === "ready";
  const { recent, shared } = files;
  const folders = [...files.folders.team, ...files.folders.mine];
  const sharedFolders = files.folders.shared.slice(0, shownAtFirst);
  const rows = (list: DriveFiles["recent"]) => (
    <ul className="ph-chats">
      <FileRows files={list} about="place" actions={actions} />
    </ul>
  );
  if (!ready)
    return (
      <>
        <DriveNotice files={files} />
        {recent.length === 0 ? (
          <NothingYet />
        ) : (
          <DriveSection id="files" title={t("files.all")}>
            {rows(recent)}
          </DriveSection>
        )}
        {actions.sheets}
      </>
    );
  return (
    <>
      {recent.length === 0 ? (
        <NothingYet />
      ) : (
        <DriveSection id="recent" title={t("drive.recent.title")} to={recent.length > shownAtFirst ? recentPath : null}>
          {rows(recent.slice(0, shownAtFirst))}
        </DriveSection>
      )}
      <DriveSection
        id="folders"
        title={t("files.folders")}
        to={foldersPath}
        all={t("phoneScreens.drive.seeAllFolders")}
      >
        {folders.length > 0 ? (
          <ul className="ph-chats ph-folder-cards">
            {folders.slice(0, shownAtFirst).map((folder) => (
              <FolderCard key={folder.id} folder={folder} onHold={folderMenu.hold} />
            ))}
          </ul>
        ) : (
          <p className="ph-help">{t("phoneScreens.drive.noFolders")}</p>
        )}
      </DriveSection>
      {shared.length + sharedFolders.length > 0 ? (
        <DriveSection id="shared" title={t("drive.shared.title")} to={sharedPath}>
          <ul className="ph-chats">
            <FolderRows folders={sharedFolders} onHold={folderMenu.hold} />
            <FileRows files={shared.slice(0, shownAtFirst - sharedFolders.length)} about="owner" actions={actions} />
          </ul>
        </DriveSection>
      ) : null}
      <ChatFilesNote chats={files.chats} />
      {folderMenu.menu}
      {actions.sheets}
    </>
  );
}

export function PhoneDriveHome() {
  const { t } = useI18n();
  const offline = useOffline();
  const files = useDriveFiles();
  useKeptScroll("drive", !files.loading && !files.error);
  return (
    <main className="main ph-screen" data-ph-scroll>
      <PhoneTop title={t("phoneScreens.nav.drive")}>
        {offline || files.loading ? null : (
          <AddToDrive parentId={null} saves={files.gate.state === "ready"} teams={files.canCreateTeam} round />
        )}
      </PhoneTop>
      {offline ? null : <PullToRefresh />}
      {offline ? null : (
        <Link className="ph-find ph-find-go" to={findPath()} onClick={() => feel("tap")}>
          <MagnifyingGlassIcon size={20} weight="bold" aria-hidden="true" />
          {t("phoneScreens.drive.search")}
        </Link>
      )}
      {offline ? null : <SendingRows />}
      {offline ? (
        <DriveOffline />
      ) : files.loading ? (
        <DriveSkeleton />
      ) : files.error ? (
        <DriveFailed error={files.error} onRetry={files.retry} />
      ) : (
        <Lists files={files} />
      )}
    </main>
  );
}
