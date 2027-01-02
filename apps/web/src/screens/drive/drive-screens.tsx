import { CaretRightIcon, FolderPlusIcon, HardDrivesIcon, UsersIcon } from "@phosphor-icons/react";
import { FolderIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { canDo, type DriveItem } from "@polen/shared";
import { EmptyState, ErrorState, SkeletonText } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import {
  driveApi,
  driveKeys,
  useCanCreateScreensFiles,
  useDriveItem,
  useDriveLinks,
  useDriveList,
  useDriveStatus,
} from "./api.ts";
import { driveHomePath } from "../files/places.ts";
import { useDriveFolder } from "./known-item.ts";
import { PersonAvatar } from "../../components/person-avatar.tsx";
import { DriveShareDialog } from "./share-dialog.tsx";
import { DriveNameDialog } from "./drive-dialogs.tsx";
import { DriveGate } from "./drive-gate.tsx";
import { DetailsPanel } from "../files/details-panel.tsx";
import { EntryFilters, EntryTable, EntryTableLoading, FolderShape, useDriveDrop } from "../files/entry-view.tsx";
import { useLibraryItems, useUpload } from "../files/library-data.tsx";
import {
  entryCategories,
  entryPeople,
  entryStatuses,
  filterEntries,
  folderEntries,
  noEntryFilters,
  sectionsByDate,
  type EntryFilters as Filters,
} from "../files/my-files.ts";
import { DrivePage } from "./drive-page.tsx";
import { NewMenu } from "../files/my-files-place.tsx";
import { useMoveToTrash } from "./trash.tsx";
import "../files/files.css";

export function useNewFolder(parentId: string | null) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [dialogState, setDialogState] = useState({ open: false, session: 0 });
  const start = () => setDialogState((current) => ({ open: true, session: current.session + 1 }));
  const dialog = (
    <DriveNameDialog
      key={`folder-${dialogState.session}`}
      open={dialogState.open}
      title={t("drive.newFolder")}
      initial=""
      submitLabel={t("drive.create")}
      onSubmit={async (title) => {
        await driveApi.createFolder(title, parentId);
        void client.invalidateQueries({ queryKey: driveKeys.list(parentId) });
      }}
      onClose={() => setDialogState((current) => ({ ...current, open: false }))}
    />
  );
  return { start, dialog };
}

export function useNewScreensFile(parentId: string | null) {
  const { t } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [dialogState, setDialogState] = useState({ open: false, session: 0 });
  const start = () => setDialogState((current) => ({ open: true, session: current.session + 1 }));
  const dialog = (
    <DriveNameDialog
      key={`screens-${dialogState.session}`}
      open={dialogState.open}
      title={t("drive.newScreens")}
      initial=""
      submitLabel={t("drive.create")}
      onSubmit={async (title) => {
        const created = await driveApi.createScreensFile(title, parentId);
        void client.invalidateQueries({ queryKey: driveKeys.list(parentId) });
        void navigate(`/drive/i/${created.item.id}`);
      }}
      onClose={() => setDialogState((current) => ({ ...current, open: false }))}
    />
  );
  return { start, dialog };
}

function FolderItems({ folder, canCreate, onCreate }: { folder: DriveItem; canCreate: boolean; onCreate: () => void }) {
  const { t } = useI18n();
  const list = useDriveList(folder.id);
  const library = useLibraryItems("");
  const links = useDriveLinks();
  const trash = useMoveToTrash();
  const drop = useDriveDrop();
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(noEntryFilters);
  const { folders, files } = useMemo(
    () => folderEntries(list.data ?? [], library.items, links.data ?? []),
    [list.data, library.items, links.data],
  );
  const status = useDriveStatus();
  const meId = status.data?.state === "ready" ? status.data.person.id : null;
  const sections = useMemo(
    () => sectionsByDate(filterEntries(files, filters, { column: "editor", meId }), Date.now()),
    [files, filters, meId],
  );
  const people = useMemo(() => entryPeople(files, "editor", meId), [files, meId]);
  const categories = useMemo(() => entryCategories(files), [files]);
  const statuses = useMemo(() => entryStatuses(files), [files]);
  const focused = focusedKey ? (files.find((entry) => entry.key === focusedKey) ?? null) : null;
  if (list.isLoading) return <EntryTableLoading showEditor />;
  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data?.length) {
    return (
      <>
        {trash.notice}
        <EmptyState icon={<FolderIcon size={26} />} title={t("drive.folderEmpty")}>
          <p className="sub2">{t(canCreate ? "drive.folderEmptyHelp" : "drive.folderEmptyViewer")}</p>
          {canCreate ? (
            <button className="btn p" onClick={onCreate}>
              <FolderPlusIcon size={15} />
              {t("drive.newFolder")}
            </button>
          ) : null}
        </EmptyState>
      </>
    );
  }
  return (
    <>
      {trash.notice}
      {files.length > 0 ? (
        <EntryFilters
          filters={filters}
          categories={categories}
          statuses={statuses}
          people={people}
          onChange={setFilters}
        />
      ) : null}
      {files.length > 0 && sections.length === 0 ? <p className="sub2 lib-no-results">{t("files.noResults")}</p> : null}
      <EntryTable
        sections={sections}
        folders={folders}
        showEditor
        onTrash={trash.moveToTrash}
        drop={drop}
        focusedKey={focused?.key ?? null}
        onFocus={(entry) => setFocusedKey(entry.key)}
      />
      {focused ? <DetailsPanel entry={focused} onClose={() => setFocusedKey(null)} /> : null}
    </>
  );
}

function TeamAccessButton({ folder }: { folder: DriveItem }) {
  const { t } = useI18n();
  const [share, setShare] = useState({ open: false, session: 0 });
  const open = () => setShare((current) => ({ open: true, session: current.session + 1 }));
  return (
    <>
      <button type="button" className="btn" onClick={open}>
        <UsersIcon size={17} weight="bold" />
        {t("drive.team.access")}
      </button>
      <DriveShareDialog
        key={share.session}
        open={share.open}
        item={folder}
        onClose={() => setShare((current) => ({ ...current, open: false }))}
      />
    </>
  );
}

const teamMark = "\u0000";

function withTeam(line: string, team: string) {
  const [before, after = ""] = line.split(teamMark);
  return (
    <>
      {before}
      <strong className="files-team-name">{team}</strong>
      {after}
    </>
  );
}

function TeamFolderHeader({ folder }: { folder: DriveItem }) {
  const { t, plural } = useI18n();
  const readers = folder.readers;
  const count = readers?.count ?? 0;
  return (
    <div className="files-team">
      <FolderShape folder={folder} big />
      <div className="files-team-text">
        <h1 className="files-team-title">{folder.title}</h1>
        <div className="files-team-line">
          {readers && readers.people.length > 0 ? (
            <span className="files-avatars" aria-hidden="true">
              {readers.people.map((person) => (
                <PersonAvatar
                  key={person.id}
                  seed={person.id}
                  name={person.name}
                  picture={person.picture}
                  className="files-avatar"
                />
              ))}
            </span>
          ) : null}
          <span>
            {folder.teamName
              ? withTeam(plural("drive.team.line", count, { team: teamMark }), folder.teamName)
              : readers?.company
                ? t("files.readers.company")
                : t("drive.team.folder")}
          </span>
        </div>
      </div>
    </div>
  );
}

function FolderCrumbs({ folder }: { folder: DriveItem }) {
  const { t } = useI18n();
  const parent = useDriveItem(folder.parentId ?? undefined);
  const up = folder.parentId
    ? { to: `/drive/f/${folder.parentId}`, label: parent.data?.title ?? "…" }
    : folder.teamFolder
      ? { to: null, label: t("files.tree.company") }
      : { to: driveHomePath, label: t("files.place.mine") };
  return (
    <nav className="files-crumbs" aria-label={t("files.path")}>
      {up.to ? (
        <Link to={up.to} className="files-crumb">
          {up.label}
        </Link>
      ) : (
        <span className="files-crumb">{up.label}</span>
      )}
      <CaretRightIcon size={12} weight="bold" aria-hidden="true" />
      {folder.teamFolder ? (
        <span className="files-crumb-current">{folder.title}</span>
      ) : (
        <h1 className="files-crumb-current">{folder.title}</h1>
      )}
    </nav>
  );
}

function FolderCrumbsSkeleton() {
  return (
    <span className="files-crumbs" aria-hidden="true">
      <SkeletonText width={72} className="files-crumb" />
      <CaretRightIcon size={12} weight="bold" />
      <SkeletonText width={120} className="files-crumb-current" />
    </span>
  );
}

function FolderBody({ folder, onCreate }: { folder: DriveItem; onCreate: () => void }) {
  const canCreate = canDo(folder.access, "write", folder.kind);
  const [query] = useSearchParams();
  const share = query.get("share");
  return (
    <>
      {folder.teamFolder ? <TeamFolderHeader folder={folder} /> : null}
      <FolderItems folder={folder} canCreate={canCreate} onCreate={onCreate} />
      <RequestedShareDialog key={`${folder.id}:${share ?? ""}`} folder={folder} requested={share === "requests"} />
    </>
  );
}

function RequestedShareDialog({ folder, requested }: { folder: DriveItem; requested: boolean }) {
  const [open, setOpen] = useState(() => requested && canDo(folder.access, "share", folder.kind));
  return <DriveShareDialog open={open} item={folder} onClose={() => setOpen(false)} />;
}

export function DriveFolderScreen() {
  const { t } = useI18n();
  const { folderId } = useParams();
  const folder = useDriveFolder(folderId);
  const newFolder = useNewFolder(folderId ?? null);
  const newScreens = useNewScreensFile(folderId ?? null);
  const screensAllowed = useCanCreateScreensFiles();
  const missing = folder.error instanceof ApiError && folder.error.status === 404;
  const canCreate = folder.data ? canDo(folder.data.access, "write", folder.data.kind) : false;
  const upload = useUpload(canCreate && folderId ? { parentId: folderId } : null);
  return (
    <DrivePage
      title={folder.data?.title ?? t("drive.title")}
      heading={
        folder.data ? <FolderCrumbs folder={folder.data} /> : folder.isLoading ? <FolderCrumbsSkeleton /> : undefined
      }
      actions={
        <>
          {folder.data?.teamFolder ? <TeamAccessButton folder={folder.data} /> : null}
          {canCreate ? (
            <NewMenu
              busy={upload.busy}
              onUpload={upload.pick}
              onFolder={newFolder.start}
              onTeamFolder={null}
              onScreens={screensAllowed ? newScreens.start : null}
            />
          ) : null}
        </>
      }
    >
      {upload.field}
      <DriveGate loading={<EntryTableLoading showEditor />}>
        {() => {
          if (folder.isLoading) return <EntryTableLoading showEditor />;
          if (missing) {
            return (
              <EmptyState icon={<HardDrivesIcon size={26} />} title={t("drive.folderNotFound")}>
                <Link to={driveHomePath} className="btn sm">
                  {t("drive.backToMine")}
                </Link>
              </EmptyState>
            );
          }
          if (folder.error || !folder.data) {
            return <ErrorState error={folder.error} onRetry={() => void folder.refetch()} />;
          }
          return <FolderBody folder={folder.data} onCreate={newFolder.start} />;
        }}
      </DriveGate>
      {newFolder.dialog}
      {newScreens.dialog}
    </DrivePage>
  );
}
