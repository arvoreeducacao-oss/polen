import { FolderIcon, FolderSimpleUserIcon, LaptopIcon, UsersIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { DriveMe, DriveSearchResult } from "@polen/shared";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveSearch, useDriveStatus } from "../drive/api.ts";
import { useDriveSavedTargets } from "../drive/save-dialog.tsx";
import { queryWords } from "../search/merge.ts";
import { Highlighted } from "../search/search-result.tsx";
import { EntryFilters, EntryIcon, NamedTableLoading, entryTypeLabel } from "./entry-view.tsx";
import { FilesHeadCount } from "./files-frame.tsx";
import { driveKey, useLibraryItems } from "./library-data.tsx";
import {
  driveEntry,
  entryCategories,
  entryPeople,
  filterEntries,
  localEntry,
  noEntryFilters,
  type EntryFilters as Filters,
  type FileEntry,
} from "./my-files.ts";
import "../search/search.css";

type Found = { entry: FileEntry; snippet: string; where: { icon: ReactNode; label: string } };

function whereOf(result: DriveSearchResult, me: DriveMe, mine: string, shared: string): Found["where"] {
  const { item, path } = result;
  const last = path.at(-1);
  if (last) {
    return {
      icon: item.teamFolder ? <FolderSimpleUserIcon size={15} weight="bold" /> : <FolderIcon size={15} weight="bold" />,
      label: last,
    };
  }
  if (item.ownerId === me.id) return { icon: <FolderIcon size={15} weight="bold" />, label: mine };
  return { icon: <UsersIcon size={15} weight="bold" />, label: shared };
}

function ResultsProblem({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="files-results-problem" role="alert">
      <WarningCircleIcon size={15} aria-hidden="true" />
      <span>{text}</span>
      <button type="button" className="btn sm" onClick={onRetry}>
        {t("common.retry")}
      </button>
    </div>
  );
}

function NoResults({ query, onClear }: { query: string; onClear: () => void }) {
  const { t } = useI18n();
  return (
    <div className="files-empty">
      <RastroSeal size={56} radius={15} />
      <h2 className="files-empty-title">{t("files.results.empty", { query })}</h2>
      <p className="files-empty-text">{t("files.results.emptyHelp")}</p>
      <div className="files-empty-actions">
        <button type="button" className="btn" onClick={onClear}>
          {t("files.results.clear")}
        </button>
      </div>
    </div>
  );
}

function ResultsTable({ found, words }: { found: Found[]; words: readonly string[] }) {
  const { t, relativeTime } = useI18n();
  return (
    <div className="files-table files-results-table" role="table">
      <div className="files-row head" role="row">
        <span role="columnheader" />
        <span role="columnheader">{t("files.column.name")}</span>
        <span role="columnheader" className="files-col-readers">
          {t("files.column.where")}
        </span>
        <span role="columnheader" className="files-col-modified">
          {t("files.column.modified")}
        </span>
        <span role="columnheader" />
      </div>
      {found.map(({ entry, snippet, where }) => (
        <div key={entry.key} className="files-row files-result" role="row">
          <span role="cell" />
          <span role="cell" className="files-name">
            <EntryIcon category={entry.category} />
            <span className="files-two">
              <Link to={entry.href} className="files-title" title={entry.title}>
                <Highlighted text={entry.title} words={words} />
              </Link>
              {snippet ? (
                <small className="files-snippet">
                  <Highlighted text={snippet} words={words} />
                </small>
              ) : null}
            </span>
            <span className="sr-only">{t(entryTypeLabel(entry.category))}</span>
            {entry.origin === "made" ? (
              <span className="files-why made">
                <i className="files-why-grain" aria-hidden="true" />
                {t("files.why.made")}
              </span>
            ) : null}
          </span>
          <span role="cell" className="files-col-readers files-where">
            <span aria-hidden="true">{where.icon}</span>
            <span className="files-where-label">{where.label}</span>
          </span>
          <span role="cell" className="files-col-modified muted num">
            {relativeTime(entry.updatedAt)}
          </span>
          <span role="cell" />
        </div>
      ))}
    </div>
  );
}

export function FilesSearchResults({ query, onClear }: { query: string; onClear: () => void }) {
  const { t, plural } = useI18n();
  const status = useDriveStatus();
  const me = status.data?.state === "ready" ? status.data.person : null;
  const library = useLibraryItems(query);
  const drive = useDriveSearch(query, null, me !== null);
  const savedToDrive = useDriveSavedTargets();
  const [filters, setFilters] = useState<Filters>(noEntryFilters);
  const words = queryWords(query);
  const driveWaiting = me !== null && drive.isLoading;
  const driveFailed = me !== null && Boolean(drive.error);
  const mine = t("files.place.mine");
  const sharedLabel = t("files.tree.shared");
  const localLabel = t("files.results.chats");

  const found = useMemo<Found[]>(() => {
    const fromDrive = me
      ? (drive.data?.results ?? []).map((result) => ({
          entry: driveEntry(result.item, null),
          snippet: result.snippet,
          where: whereOf(result, me, mine, sharedLabel),
        }))
      : [];
    const local = library.items
      .filter((item) => !me || !savedToDrive.has(driveKey(item)))
      .map((item) => ({
        entry: localEntry(item),
        snippet: "",
        where: { icon: <LaptopIcon size={15} weight="bold" />, label: localLabel },
      }));
    return [...fromDrive, ...local];
  }, [me, drive.data, library.items, savedToDrive, mine, sharedLabel, localLabel]);

  const entries = useMemo(() => found.map((item) => item.entry), [found]);
  const meId = me?.id ?? null;
  const people = useMemo(() => entryPeople(entries, "editor", meId), [entries, meId]);
  const categories = useMemo(() => entryCategories(entries), [entries]);
  const shown = useMemo(() => {
    const kept = new Set(filterEntries(entries, filters, { column: "editor", meId }).map((entry) => entry.key));
    return found.filter((item) => kept.has(item.entry.key));
  }, [found, entries, filters, meId]);

  const waiting = library.loading || driveWaiting;

  return (
    <>
      {waiting || found.length === 0 ? null : (
        <FilesHeadCount>{plural("files.results.count", found.length)}</FilesHeadCount>
      )}
      {driveFailed ? (
        <ResultsProblem
          text={t("files.results.driveFailed")}
          onRetry={() => {
            void status.refetch();
            void drive.refetch();
          }}
        />
      ) : null}
      {library.error ? <ResultsProblem text={t("files.results.chatsFailed")} onRetry={library.retry} /> : null}
      {waiting ? (
        <NamedTableLoading
          className="files-results-table"
          personLabel="files.column.where"
          dateLabel="files.column.modified"
        />
      ) : found.length === 0 ? (
        driveFailed || library.error ? null : (
          <NoResults query={query} onClear={onClear} />
        )
      ) : (
        <>
          <EntryFilters filters={filters} categories={categories} people={people} onChange={setFilters} />
          {shown.length === 0 ? (
            <p className="sub2 lib-no-results">{t("files.noResults")}</p>
          ) : (
            <ResultsTable found={shown} words={words} />
          )}
        </>
      )}
    </>
  );
}
