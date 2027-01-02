import {
  CircleNotchIcon,
  CloudSlashIcon,
  FolderPlusIcon,
  FolderSimpleUserIcon,
  PlusIcon,
  UploadSimpleIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { AppsIcon, ChatIcon, FolderIcon } from "../../components/icons.tsx";
import { useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Floating } from "../../components/floating.tsx";
import { releasePollen } from "../../components/pollen-burst.tsx";
import { EmptyState, ErrorState, LoadingNote } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { usePopover } from "../work/shared/hooks.ts";
import { useDriveList, useDriveStatus } from "../drive/api.ts";
import { useNewFolder } from "../drive/drive-screens.tsx";
import { DriveOfflineHome } from "../drive/offline.tsx";
import { useNewTeamFolder, useTeamFoldersState } from "../drive/team-folders.tsx";
import { useMoveToTrash } from "../drive/trash.tsx";
import { EntryTable, EntryTableSkeleton, FolderCards, FolderCardsSkeleton, useDriveDrop } from "./entry-view.tsx";
import { DetailsPanel } from "./details-panel.tsx";
import { FilesHeadActions } from "./files-frame.tsx";
import { useChatFiles, useUpload } from "./library-data.tsx";
import { ResultsProblem } from "./results-problem.tsx";
import { localEntry, rootEntries, sectionsByDate, sortByUpdated } from "./my-files.ts";

export function NewMenu({
  busy,
  onUpload,
  onFolder,
  onTeamFolder,
  onScreens = null,
}: {
  busy: boolean;
  onUpload: () => void;
  onFolder: (() => void) | null;
  onTeamFolder: (() => void) | null;
  onScreens?: (() => void) | null;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className="btn p"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={(event) => {
          releasePollen(event.currentTarget);
          setOpen((value) => !value);
        }}
      >
        {busy ? <CircleNotchIcon size={17} className="spin" /> : <PlusIcon size={17} weight="bold" />}
        {busy ? t("files.uploading") : t("files.new")}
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
          <button
            className="menu-row"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onUpload();
            }}
          >
            <UploadSimpleIcon size={15} className="menu-icon" />
            {t("files.uploadFile")}
          </button>
          {onFolder ? (
            <button
              className="menu-row"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onFolder();
              }}
            >
              <FolderPlusIcon size={15} className="menu-icon" />
              {t("drive.newFolder")}
            </button>
          ) : null}
          {onTeamFolder ? (
            <button
              className="menu-row"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onTeamFolder();
              }}
            >
              <FolderSimpleUserIcon size={15} className="menu-icon" />
              {t("drive.team.new")}
            </button>
          ) : null}
          {onScreens ? (
            <button
              className="menu-row"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onScreens();
              }}
            >
              <AppsIcon size={15} className="menu-icon" />
              {t("drive.newScreens")}
            </button>
          ) : null}
        </Floating>
      ) : null}
    </div>
  );
}

function SkeletonList({ drive }: { drive: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <LoadingNote />
      {drive ? (
        <Section title={t("files.folders")}>
          <FolderCardsSkeleton />
        </Section>
      ) : null}
      <Section title={t("files.all")}>
        <EntryTableSkeleton showEditor={drive} />
      </Section>
    </>
  );
}

function Section({ title, note, children }: { title: string; note?: string | null; children: ReactNode }) {
  return (
    <section className="files-section" aria-label={title}>
      <div className="files-section-head">
        <h2 className="files-section-title">{title}</h2>
        {note ? (
          <span className="files-section-note" role="status">
            {note}
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function MyFilesPlace({ query }: { query: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const status = useDriveStatus();
  const state = status.data?.state;
  const ready = state === "ready";
  const chats = useChatFiles(ready, ready ? "" : query);
  const root = useDriveList(null, ready);
  const upload = useUpload(ready ? { parentId: null } : null);
  const newFolder = useNewFolder(null);
  const newTeamFolder = useNewTeamFolder();
  const team = useTeamFoldersState();
  const trash = useMoveToTrash();
  const drop = useDriveDrop();
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  const { folders, files } = useMemo(
    () =>
      ready
        ? rootEntries(root.data ?? [], chats.items, chats.links)
        : { folders: [], files: sortByUpdated(chats.items.map(localEntry)) },
    [ready, root.data, chats.items, chats.links],
  );
  const teamFolders = team.folders.data?.items;
  const allFolders = useMemo(() => [...folders, ...(teamFolders ?? [])], [teamFolders, folders]);
  const sections = useMemo(() => sectionsByDate(files, Date.now()), [files]);
  const empty = files.length === 0 && allFolders.length === 0 && query.length === 0;
  const loading = chats.loading || (ready && (root.isLoading || team.folders.isLoading)) || (chats.waiting && empty);
  const chatsFailed = ready && !empty && Boolean(chats.error);
  const error = (chatsFailed ? null : chats.error) ?? (ready ? (root.error ?? team.folders.error) : null);
  const focused = focusedKey ? (files.find((entry) => entry.key === focusedKey) ?? null) : null;

  let body: ReactNode;
  if (loading) body = <SkeletonList drive={ready} />;
  else if (error) {
    body = (
      <ErrorState
        error={error}
        onRetry={() => {
          void chats.retry();
          void root.refetch();
          void team.folders.refetch();
        }}
      />
    );
  } else if (empty) {
    body = (
      <EmptyState icon={<FolderIcon size={26} />} title={t("files.empty")}>
        <p className="sub2">{t("files.emptyHelp")}</p>
        <div className="row lib-empty-actions">
          <button className="btn p" onClick={() => navigate("/")}>
            <ChatIcon size={15} />
            {t("files.startChat")}
          </button>
          <button className="btn" onClick={upload.pick}>
            <UploadSimpleIcon size={15} />
            {t("files.uploadFile")}
          </button>
        </div>
      </EmptyState>
    );
  } else {
    const list =
      files.length === 0 && chats.waiting ? null : files.length === 0 ? (
        <p className="sub2 lib-no-results">{t("files.noResults")}</p>
      ) : (
        <EntryTable
          sections={sections}
          showEditor={ready}
          onTrash={trash.moveToTrash}
          drop={drop}
          focusedKey={focused?.key ?? null}
          onFocus={(entry) => setFocusedKey(entry.key)}
        />
      );
    body = (
      <>
        {allFolders.length > 0 ? (
          <Section title={t("files.folders")}>
            <FolderCards folders={allFolders} drop={drop} />
          </Section>
        ) : null}
        {chatsFailed ? <ResultsProblem text={t("files.chats.failed")} onRetry={() => void chats.retry()} /> : null}
        {files.length > 0 || query || chats.waiting ? (
          <Section title={t("files.all")} note={chats.waiting ? t("files.chats.waiting") : null}>
            {list}
          </Section>
        ) : null}
      </>
    );
  }

  return (
    <>
      <FilesHeadActions>
        <button className="btn" onClick={upload.pick} disabled={upload.busy}>
          <UploadSimpleIcon size={17} weight="bold" />
          {t("files.upload")}
        </button>
        <NewMenu
          busy={upload.busy}
          onUpload={upload.pick}
          onFolder={ready ? newFolder.start : null}
          onTeamFolder={ready && team.canCreate ? newTeamFolder.start : null}
        />
      </FilesHeadActions>
      {upload.field}
      {trash.notice}
      {state === "unreachable" ? <DriveOfflineHome onRetry={() => void status.refetch()} /> : null}
      {state === "device_revoked" ? (
        <div className="notice files-notice" role="status">
          <CloudSlashIcon size={18} />
          <div className="nx">{t("files.drive.revoked")}</div>
        </div>
      ) : null}
      {upload.failed ? (
        <div className="notice error lib-notice" role="alert">
          <WarningCircleIcon size={18} />
          <div className="nx">{t("files.uploadFailed", { name: upload.failed })}</div>
        </div>
      ) : null}
      {body}
      {focused ? <DetailsPanel entry={focused} onClose={() => setFocusedKey(null)} /> : null}
      {newFolder.dialog}
      {newTeamFolder.dialog}
    </>
  );
}
