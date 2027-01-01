import { FolderOpenIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import type { DriveMe } from "@polen/shared";
import { ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { EntryFilters, EntryTable, EntryTableLoading, FolderShape, useDriveDrop } from "../files/entry-view.tsx";
import {
  driveEntry,
  entryCategories,
  entryPeople,
  filterEntries,
  noEntryFilters,
  sectionsByDate,
  type EntryFilters as Filters,
} from "../files/my-files.ts";
import { driveHomePath } from "../files/places.ts";
import { useDriveShared } from "./api.ts";
import { DriveGate } from "./drive-gate.tsx";
import { useMoveToTrash } from "./trash.tsx";

function SharedEmpty() {
  const { t } = useI18n();
  return (
    <div className="files-empty">
      <FolderShape folder={null} big />
      <h2 className="files-empty-title">{t("drive.shared.empty")}</h2>
      <p className="files-empty-text">{t("drive.shared.emptyHelp")}</p>
      <div className="files-empty-actions">
        <Link to={driveHomePath} className="btn">
          <FolderOpenIcon size={17} weight="bold" />
          {t("files.goMine")}
        </Link>
      </div>
    </div>
  );
}

const sharedSkeleton = <EntryTableLoading showEditor personColumn="owner" dateLabel="files.column.when" />;

function SharedList({ me }: { me: DriveMe }) {
  const shared = useDriveShared(true, { q: "", order: "newest" });
  const trash = useMoveToTrash();
  const drop = useDriveDrop();
  const [filters, setFilters] = useState<Filters>(noEntryFilters);
  const items = useMemo(() => shared.data ?? [], [shared.data]);
  const folders = useMemo(() => items.filter((item) => item.kind === "folder"), [items]);
  const files = useMemo(
    () => items.filter((item) => item.kind !== "folder").map((item) => driveEntry(item, null)),
    [items],
  );
  const people = useMemo(() => entryPeople(files, "owner", me.id), [files, me.id]);
  const categories = useMemo(() => entryCategories(files), [files]);
  const sections = useMemo(
    () => sectionsByDate(filterEntries(files, filters, { column: "owner", meId: me.id }), Date.now()),
    [files, filters, me.id],
  );
  if (shared.isLoading) return sharedSkeleton;
  if (shared.error) return <ErrorState error={shared.error} onRetry={() => void shared.refetch()} />;
  if (items.length === 0) return <SharedEmpty />;
  return (
    <>
      {trash.notice}
      {files.length > 0 ? (
        <EntryFilters
          filters={filters}
          categories={categories}
          people={people}
          personColumn="owner"
          onChange={setFilters}
        />
      ) : null}
      <EntryTable
        sections={sections}
        folders={folders}
        showEditor
        personColumn="owner"
        dateLabel="files.column.when"
        onTrash={trash.moveToTrash}
        drop={drop}
      />
    </>
  );
}

export function DriveSharedBody() {
  return <DriveGate loading={sharedSkeleton}>{(me) => <SharedList me={me} />}</DriveGate>;
}
