import { CaretDownIcon, XIcon } from "@phosphor-icons/react";
import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { DriveItem } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { useDriveItem, useDriveList, useDriveSearch } from "../../screens/drive/api.ts";
import { statusName } from "../../screens/drive/status.tsx";
import { entryFilterLabel } from "../../screens/files/entry-view.tsx";
import { useChatFiles } from "../../screens/files/library-data.tsx";
import { folderEntries, unsavedEntries } from "../../screens/files/my-files.ts";
import { queryWords } from "../../screens/search/merge.ts";
import { FindField, useTypedQuery } from "../find-line.tsx";
import { useLeave } from "../leave.ts";
import { useKeptScroll } from "../scroller.ts";
import { PhoneBlank } from "../states.tsx";
import { feel } from "../touch.ts";
import { useDriveActions } from "./drive-actions.tsx";
import {
  ChatFilesComing,
  DriveFailed,
  DriveOffline,
  DriveSection,
  DriveSkeleton,
  useFolderMenu,
} from "./drive-parts.tsx";
import { FileRows, FolderRows } from "./file-list.tsx";
import { fileOfEntry, type PhoneFile } from "./files.ts";
import { FilterSheet } from "./filter-sheet.tsx";
import {
  editorsOf,
  everyFile,
  filteredFiles,
  filterParams,
  filtersOf,
  folderParam,
  foundInDrive,
  hasFilter,
  type FindFilters,
} from "./find.ts";
import { findParam, folderPath, homePath } from "./paths.ts";
import { useDriveFiles } from "./use-drive-files.ts";

type Finding = {
  files: PhoneFile[];
  folders: DriveItem[];
  loading: boolean;
  error: unknown;
  partial: boolean;
  coming: boolean;
  retry: () => Promise<{ isError: boolean }>;
};

const nothing: never[] = [];

function useFinding(query: string, folderId: string | null): Finding & { meId: string | null } {
  const everything = useDriveFiles();
  const meId = everything.me?.id ?? null;
  const ready = meId !== null;
  const inside = useDriveList(folderId, ready && folderId !== null && query === "");
  const drive = useDriveSearch(query, null, ready, folderId);
  const chats = useChatFiles(ready, query);

  const all = useMemo(
    () => everyFile(everything.recent, everything.mine, everything.shared),
    [everything.recent, everything.mine, everything.shared],
  );
  const listed = useMemo(() => {
    const { folders, files } = folderEntries(inside.data ?? nothing, chats.items, chats.links);
    return { folders, files: everyFile(files.map((entry) => fileOfEntry(entry))) };
  }, [inside.data, chats.items, chats.links]);
  const found = useMemo(() => {
    const inDrive = meId ? foundInDrive(drive.data?.results ?? nothing, meId) : { folders: [], files: [] };
    const local = folderId ? [] : unsavedEntries(chats.items, chats.links).map((entry) => fileOfEntry(entry));
    return { folders: inDrive.folders, files: [...inDrive.files, ...local] };
  }, [meId, drive.data, folderId, chats.items, chats.links]);

  if (query === "" && folderId)
    return {
      ...listed,
      meId,
      loading: everything.gate.state === "loading" || inside.isLoading,
      error: inside.error,
      partial: false,
      coming: false,
      retry: () => inside.refetch(),
    };
  if (query === "")
    return {
      files: all,
      folders: nothing,
      meId,
      loading: everything.loading,
      error: everything.error,
      partial: false,
      coming: everything.chats.waiting,
      retry: everything.retry,
    };
  const failed = drive.error ?? chats.error;
  const empty = found.files.length + found.folders.length === 0;
  const coming = chats.waiting && folderId === null;
  return {
    ...found,
    meId,
    loading: everything.gate.state === "loading" || chats.loading || (ready && drive.isLoading) || (coming && empty),
    error: empty ? failed : null,
    partial: Boolean(failed) && !empty,
    coming,
    retry: async () => {
      const again = await Promise.all([
        ...(chats.error ? [chats.retry()] : []),
        ...(drive.error ? [drive.refetch()] : []),
      ]);
      return { isError: again.some((result) => result.isError) };
    },
  };
}

function FilterChip({
  name,
  chosen,
  onOpen,
  onClear,
}: {
  name: string;
  chosen: string | null;
  onOpen?: () => void;
  onClear: () => void;
}) {
  const { t } = useI18n();
  if (chosen === null)
    return (
      <button
        type="button"
        className="ph-chip"
        aria-haspopup="dialog"
        onClick={() => {
          feel("tap");
          onOpen?.();
        }}
      >
        {name}
        <CaretDownIcon size={14} weight="bold" aria-hidden="true" />
      </button>
    );
  return (
    <button
      type="button"
      className="ph-chip"
      aria-pressed
      aria-label={t("phoneScreens.drive.filterOff", { name: chosen })}
      onClick={() => {
        feel("pick");
        onClear();
      }}
    >
      <span className="ph-cut">{chosen}</span>
      <XIcon size={14} weight="bold" aria-hidden="true" />
    </button>
  );
}

export function PhoneFindScreen() {
  const { t, plural } = useI18n();
  const offline = useOffline();
  const [params, setParams] = useSearchParams();
  const folderId = params.get(folderParam);
  const leave = useLeave(folderId ? folderPath(folderId) : homePath);
  const folder = useDriveItem(folderId ?? undefined).data;
  const query = params.get(findParam) ?? "";
  const filters = filtersOf(params);
  const filtering = hasFilter(filters);
  const [choosing, setChoosing] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const actions = useDriveActions();
  const folderMenu = useFolderMenu(actions);

  const change = (edit: (params: URLSearchParams) => void) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        edit(next);
        return next;
      },
      { replace: true },
    );
  const setFilters = (next: FindFilters) =>
    change((changed) => {
      for (const key of ["category", "status", "person"] as const) {
        const value = next[key];
        if (value === null) changed.delete(filterParams[key]);
        else changed.set(filterParams[key], value);
      }
    });
  const noFilters = () => setFilters({ category: null, status: null, person: null });
  const [text, setText] = useTypedQuery(query, (typed) => change((changed) => changed.set(findParam, typed)));

  const found = useFinding(query, folderId);
  const { files, folders, meId } = found;
  const shown = filtering ? filteredFiles(files, filters, meId) : files;
  const total = files.length + folders.length;
  const hidden = filtering ? total - shown.length : 0;
  const words = queryWords(query);
  const person = editorsOf(files, meId).find(({ id }) => id === filters.person);
  const personName = person?.you ? t("drive.owner.you") : (person?.name ?? t("drive.owner.someone"));
  const label = t("phoneScreens.drive.search");
  const wide = () =>
    change((changed) => {
      changed.delete(folderParam);
    });
  const heading = filters.category
    ? t(entryFilterLabel(filters.category))
    : t(query || filtering ? "phoneScreens.drive.found" : "phoneScreens.drive.allFiles");
  useKeptScroll(`find:${params.toString()}`, !found.loading);

  const empty = () => {
    if (hidden > 0)
      return (
        <PhoneBlank
          title={query ? t("phoneScreens.drive.nothingFiltered", { query }) : t("phoneScreens.drive.filteredOut")}
          text={files.length > 0 ? plural("phoneScreens.drive.outside", files.length) : undefined}
        >
          <button type="button" className="ph-bt" onClick={noFilters}>
            {plural("phoneScreens.drive.without", total)}
          </button>
        </PhoneBlank>
      );
    if (query === "") return <PhoneBlank title={t(folderId ? "drive.folderEmpty" : "files.empty")} />;
    return (
      <PhoneBlank title={t("phoneScreens.search.nothing", { query })} text={t("phoneScreens.search.nothingHelp")}>
        {folderId ? (
          <button type="button" className="ph-bt" onClick={wide}>
            {t("phoneScreens.drive.searchAll")}
          </button>
        ) : (
          <button
            type="button"
            className="ph-bt"
            onClick={() => {
              setText("");
              box.current?.focus();
            }}
          >
            {t("phoneScreens.search.clear")}
          </button>
        )}
      </PhoneBlank>
    );
  };

  return (
    <main className="main ph-screen" data-ph-scroll>
      <h1 className="sr-only">{label}</h1>
      <div className="ph-find-top" role="search">
        <FindField
          box={box}
          label={label}
          query={text}
          autoFocus={query === "" && !filtering}
          onQuery={setText}
          onClose={leave}
        />
        <div className="ph-chips">
          {folderId ? (
            <FilterChip name={label} chosen={folder?.title ?? t("drive.kind.folder")} onClear={wide} />
          ) : null}
          <FilterChip
            name={t("files.filter.type")}
            chosen={filters.category ? t(entryFilterLabel(filters.category)) : null}
            onOpen={() => setChoosing(true)}
            onClear={() => setFilters({ ...filters, category: null })}
          />
          <FilterChip
            name={t("files.filter.status")}
            chosen={filters.status ? t(statusName[filters.status]) : null}
            onOpen={() => setChoosing(true)}
            onClear={() => setFilters({ ...filters, status: null })}
          />
          <FilterChip
            name={t("phoneScreens.drive.filterPerson")}
            chosen={filters.person ? personName : null}
            onOpen={() => setChoosing(true)}
            onClear={() => setFilters({ ...filters, person: null })}
          />
        </div>
      </div>
      <div className="ph-found" onTouchMove={() => box.current?.blur()}>
        <p className="sr-only" role="status">
          {found.loading || offline ? "" : plural("files.results.count", shown.length)}
        </p>
        {offline ? (
          <DriveOffline />
        ) : found.loading ? (
          <DriveSkeleton />
        ) : found.error ? (
          <DriveFailed error={found.error} onRetry={found.retry} />
        ) : (
          <>
            {found.partial ? (
              <div className="ph-notice" role="alert">
                <span className="ph-grow">{t("phoneScreens.drive.partly")}</span>
                <button type="button" className="ph-section-go" onClick={() => void found.retry()}>
                  {t("common.retry")}
                </button>
              </div>
            ) : null}
            {!filtering && folders.length > 0 ? (
              <DriveSection id="found-folders" title={t("files.folders")} count={folders.length}>
                <ul className="ph-chats">
                  <FolderRows folders={folders} words={words} onHold={folderMenu.hold} />
                </ul>
              </DriveSection>
            ) : null}
            {shown.length > 0 ? (
              <DriveSection id="found" title={heading} count={shown.length}>
                <ul className="ph-chats">
                  <FileRows files={shown} about="place" words={words} actions={actions} />
                </ul>
              </DriveSection>
            ) : filtering || folders.length === 0 ? (
              empty()
            ) : null}
            {found.coming ? <ChatFilesComing /> : null}
            {hidden > 0 && shown.length > 0 ? (
              <button type="button" className="ph-bt ph-found-rest" onClick={noFilters}>
                {plural("phoneScreens.drive.without", total)}
              </button>
            ) : null}
          </>
        )}
      </div>
      {choosing ? (
        <FilterSheet
          files={files}
          filters={filters}
          meId={meId}
          onChange={setFilters}
          onClose={() => setChoosing(false)}
        />
      ) : null}
      {folderMenu.menu}
      {actions.sheets}
    </main>
  );
}
