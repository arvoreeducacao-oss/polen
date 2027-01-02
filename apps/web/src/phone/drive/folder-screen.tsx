import { CheckCircleIcon, DotsThreeIcon, MagnifyingGlassIcon, SortAscendingIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { canDo, type DriveItem } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { useDriveItem, useDriveLinks, useDriveList } from "../../screens/drive/api.ts";
import { useDriveGate } from "../../screens/drive/drive-gate.tsx";
import type { Words } from "../../screens/files/folder-line.ts";
import { useLibraryItems } from "../../screens/files/library-data.tsx";
import { folderEntries } from "../../screens/files/my-files.ts";
import { FolderIcon } from "../../components/icons.tsx";
import type { ItemMenuEntry } from "../item-menu.tsx";
import { MenuButton } from "../menu-button.tsx";
import { useKeptScroll } from "../scroller.ts";
import { ShareSheet } from "../share/share-sheet.tsx";
import { PhoneBlank } from "../states.tsx";
import { feel } from "../touch.ts";
import { AddToDrive } from "./add-to-drive.tsx";
import { useDriveActions, type DriveActions } from "./drive-actions.tsx";
import { ChatFilesNote, ClosedDrive, DriveFailed, DriveOffline, DriveRoom, DriveSkeleton } from "./drive-parts.tsx";
import { FileRows, FolderRows } from "./file-list.tsx";
import { fileOfEntry, inOrder, type FileOrder, type PhoneFile } from "./files.ts";
import type { LineAbout } from "./file-words.ts";
import { findPath, folderPath, foldersPath, homePath } from "./paths.ts";
import { PickBar, PickTop } from "./pick-bar.tsx";
import { SendingRows } from "./sending-rows.tsx";
import { useDriveFiles } from "./use-drive-files.ts";
import { usePicking, type Picking } from "./use-picking.ts";

const orderParam = "sort";

export function useFileOrder(): { order: FileOrder; entry: ItemMenuEntry } {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const order: FileOrder = params.get(orderParam) === "name" ? "name" : "date";
  return {
    order,
    entry: {
      id: "order",
      icon: SortAscendingIcon,
      label: t(order === "date" ? "phoneScreens.drive.orderName" : "phoneScreens.drive.orderDate"),
      onSelect: () =>
        setParams(
          (current) => {
            const changed = new URLSearchParams(current);
            if (order === "date") changed.set(orderParam, "name");
            else changed.delete(orderParam);
            return changed;
          },
          { replace: true },
        ),
    },
  };
}

export function whoSees(folder: DriveItem, { t, plural }: Words): string | null {
  const { readers, teamName } = folder;
  const count = readers?.count ?? 0;
  if (teamName) return plural("drive.team.line", count, { team: teamName });
  if (readers?.company) return t("files.readers.company");
  if (folder.teamFolder) return t("drive.team.folder");
  if (!readers) return null;
  return count > 0 ? plural("files.readers.more", count) : t("files.readers.onlyYou");
}

function FindLink({ folderId }: { folderId?: string }) {
  const { t } = useI18n();
  return (
    <Link to={findPath(folderId)} aria-label={t("phoneScreens.drive.search")} onClick={() => feel("tap")}>
      <MagnifyingGlassIcon size={22} weight="bold" aria-hidden="true" />
    </Link>
  );
}

function usePickEntry(picking: Picking): ItemMenuEntry {
  const { t } = useI18n();
  return {
    id: "pick",
    icon: CheckCircleIcon,
    label: t("phoneScreens.drive.pick"),
    onSelect: () => picking.start(),
  };
}

function ListedItems({
  folders,
  files,
  order,
  about,
  actions,
  picking,
}: {
  folders: readonly DriveItem[];
  files: readonly PhoneFile[];
  order: FileOrder;
  about: LineAbout;
  actions: DriveActions;
  picking: Picking;
}) {
  const { locale } = useI18n();
  const sorted = useMemo(() => inOrder(files, order, locale), [files, order, locale]);
  return (
    <ul className="ph-chats">
      <FolderRows folders={folders} picking={picking} />
      <FileRows files={sorted} about={about} actions={actions} picking={picking} stacked />
    </ul>
  );
}

function RequestedShare({ folder }: { folder: DriveItem }) {
  const [params] = useSearchParams();
  const [open, setOpen] = useState(
    () => params.get("share") === "requests" && canDo(folder.access, "share", folder.kind),
  );
  return open ? <ShareSheet item={folder} onClose={() => setOpen(false)} /> : null;
}

function useFolderInside(folderId: string | null) {
  const list = useDriveList(folderId, folderId !== null);
  const library = useLibraryItems("");
  const links = useDriveLinks(folderId !== null);
  const inside = useMemo(() => {
    const { folders, files } = folderEntries(list.data ?? [], library.items, links.data ?? []);
    return { folders, files: files.map((entry) => fileOfEntry(entry)) };
  }, [list.data, library.items, links.data]);
  return { list, ...inside };
}

function FolderItems({
  folder,
  inside,
  picking,
  actions,
  order,
}: {
  folder: DriveItem;
  inside: ReturnType<typeof useFolderInside>;
  picking: Picking;
  actions: DriveActions;
  order: FileOrder;
}) {
  const { t } = useI18n();
  const { list, folders, files } = inside;
  useKeptScroll(`folder:${folder.id}`, list.data !== undefined);
  if (list.isLoading) return <DriveSkeleton />;
  if (list.error) return <DriveFailed error={list.error} onRetry={() => list.refetch()} />;
  if (folders.length + files.length === 0) {
    const writes = canDo(folder.access, "write", folder.kind);
    return (
      <PhoneBlank
        icon={<FolderIcon size={30} weight="bold" />}
        title={t("drive.folderEmpty")}
        text={t(writes ? "phoneScreens.drive.folderEmptyHelp" : "drive.folderEmptyViewer")}
      />
    );
  }
  return (
    <ListedItems folders={folders} files={files} order={order} about="editor" actions={actions} picking={picking} />
  );
}

const inDrive = (files: readonly PhoneFile[]) => files.flatMap(({ item }) => (item ? [item] : []));

export function PhoneFolderScreen() {
  const { folderId } = useParams();
  return <Folder key={folderId} folderId={folderId ?? ""} />;
}

function Folder({ folderId }: { folderId: string }) {
  const words = useI18n();
  const { t } = words;
  const navigate = useNavigate();
  const offline = useOffline();
  const gate = useDriveGate();
  const folder = useDriveItem(gate.state === "ready" ? folderId : undefined);
  const actions = useDriveActions();
  const picking = usePicking();
  const pickEntry = usePickEntry(picking);
  const { order, entry } = useFileOrder();
  const item = folder.data;
  const inside = useFolderInside(item && !offline ? item.id : null);
  const all = [...inside.folders, ...inDrive(inside.files)];
  const parent = item?.parentId ? folderPath(item.parentId) : foldersPath;
  const missing = folder.error instanceof ApiError && folder.error.status === 404;
  return (
    <DriveRoom
      title={item?.title ?? ""}
      line={item ? whoSees(item, words) : null}
      parent={parent}
      top={picking.on ? <PickTop picking={picking} all={all} /> : undefined}
      over={picking.on ? <PickBar picking={picking} actions={actions} /> : null}
      actions={
        item && !offline ? (
          <div className="ph-room-duo ph-glass">
            <FindLink folderId={item.id} />
            {canDo(item.access, "write", item.kind) ? <AddToDrive parentId={item.id} saves /> : null}
            <MenuButton
              label={t("drive.more", { title: item.title })}
              icon={DotsThreeIcon}
              entries={[
                ...(all.length > 0 ? [pickEntry] : []),
                entry,
                ...actions.folderEntries(item, () => void navigate(parent, { replace: true })),
              ]}
            />
          </div>
        ) : null
      }
    >
      {offline ? (
        <DriveOffline />
      ) : gate.state === "loading" || folder.isLoading ? (
        <DriveSkeleton />
      ) : gate.state !== "ready" ? (
        <ClosedDrive gate={gate} />
      ) : missing ? (
        <PhoneBlank icon={<FolderIcon size={30} weight="bold" />} title={t("drive.folderNotFound")}>
          <Link className="ph-bt" to={foldersPath} replace onClick={() => feel("tap")}>
            {t("phoneScreens.drive.seeFolders")}
          </Link>
        </PhoneBlank>
      ) : !item ? (
        <DriveFailed error={folder.error} onRetry={() => folder.refetch()} />
      ) : (
        <>
          <SendingRows folderId={item.id} />
          <FolderItems folder={item} inside={inside} picking={picking} actions={actions} order={order} />
          <RequestedShare folder={item} />
        </>
      )}
      {actions.sheets}
    </DriveRoom>
  );
}

export function PhoneListedScreen({ place }: { place: "mine" | "shared" }) {
  const { t } = useI18n();
  const offline = useOffline();
  const files = useDriveFiles();
  const actions = useDriveActions();
  const picking = usePicking();
  const pickEntry = usePickEntry(picking);
  const { order, entry } = useFileOrder();
  const sharing = place === "shared" ? files.sharing : null;
  const folders = sharing ? files.folders.shared : [];
  const list = files[place];
  const all = [...folders, ...inDrive(list)];
  const loading = files.loading || sharing?.loading;
  const failed = files.error ? files : sharing?.error ? sharing : null;
  const title = t(sharing ? "drive.shared.title" : "drive.pick.root");
  useKeptScroll(`drive:${place}`, !loading && !failed);
  return (
    <DriveRoom
      title={title}
      parent={sharing ? homePath : foldersPath}
      top={picking.on ? <PickTop picking={picking} all={all} /> : undefined}
      over={picking.on ? <PickBar picking={picking} actions={actions} /> : null}
      actions={
        offline ? null : (
          <div className="ph-room-duo ph-glass">
            <FindLink />
            {sharing ? null : <AddToDrive parentId={null} saves={files.gate.state === "ready"} />}
            {folders.length + list.length > 0 ? (
              <MenuButton
                label={t("drive.more", { title })}
                icon={DotsThreeIcon}
                entries={[...(all.length > 0 ? [pickEntry] : []), entry]}
              />
            ) : null}
          </div>
        )
      }
    >
      {offline ? (
        <DriveOffline />
      ) : loading ? (
        <DriveSkeleton />
      ) : failed ? (
        <DriveFailed error={failed.error} onRetry={failed.retry} />
      ) : sharing && files.gate.state !== "ready" ? (
        <ClosedDrive gate={files.gate} />
      ) : folders.length + list.length === 0 ? (
        <PhoneBlank
          title={t(sharing ? "drive.shared.empty" : "files.empty")}
          text={t(sharing ? "drive.shared.emptyHelp" : "files.emptyHelp")}
        />
      ) : (
        <ListedItems
          folders={folders}
          files={list}
          order={order}
          about={sharing ? "owner" : "editor"}
          actions={actions}
          picking={picking}
        />
      )}
      {sharing || offline || loading || failed ? null : <ChatFilesNote chats={files.chats} />}
      {actions.sheets}
    </DriveRoom>
  );
}
