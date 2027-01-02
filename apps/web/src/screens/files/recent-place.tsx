import { DotsThreeIcon } from "@phosphor-icons/react";
import {
  AppsIcon,
  BuildingsIcon,
  ClockCounterClockwiseIcon,
  FileTextIcon,
  FolderIcon,
  PresentationChartIcon,
  TableIcon,
  UsersIcon,
} from "../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { DriveOpened } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { Floating } from "../../components/floating.tsx";
import { ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { PinMark, PinMenuRow, usePinActions, type PinActions } from "../drive/pin-parts.tsx";
import { useDriveShortcuts } from "../drive/shortcuts.ts";
import { usePopover } from "../work/shared/hooks.ts";
import { EntryIcon, NamedTableLoading, entryTypeLabel } from "./entry-view.tsx";
import { dateGroupLabel, recentKinds, recentSections, whereOf, type RecentKind } from "./recent.ts";

const kindLabel: Record<RecentKind, MessageKey> = {
  all: "drive.recent.all",
  app: "files.kind.app",
  document: "files.kind.document",
  spreadsheet: "files.kind.spreadsheet",
  presentation: "files.kind.presentation",
};

function KindIcon({ kind }: { kind: RecentKind }) {
  if (kind === "app") return <AppsIcon size={15} weight="bold" />;
  if (kind === "document") return <FileTextIcon size={15} weight="bold" />;
  if (kind === "spreadsheet") return <TableIcon size={15} weight="bold" />;
  if (kind === "presentation") return <PresentationChartIcon size={15} weight="bold" />;
  return null;
}

function Where({ entry }: { entry: DriveOpened }) {
  const { t } = useI18n();
  const where = whereOf(entry);
  let icon: ReactNode = <FolderIcon size={15} weight="bold" />;
  let label = entry.parentTitle ?? t("files.place.mine");
  if (where === "company") {
    icon = <BuildingsIcon size={15} weight="bold" />;
    label = t("files.tree.company");
  } else if (where === "shared") {
    icon = <UsersIcon size={15} weight="bold" />;
    label = t("files.tree.shared");
  }
  return (
    <span role="cell" className="files-col-readers files-where">
      <span aria-hidden="true">{icon}</span>
      <span className="files-where-label">{label}</span>
    </span>
  );
}

function RecentMenu({ entry, pins }: { entry: DriveOpened; pins: PinActions }) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  if (!pins.ready) return null;
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        type="button"
        className="ib"
        aria-label={t("drive.more", { title: entry.title })}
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
          <PinMenuRow
            target={{ itemId: entry.itemId, title: entry.title }}
            actions={pins}
            onDone={() => setOpen(false)}
          />
        </Floating>
      ) : null}
    </div>
  );
}

function RecentTable({ recent }: { recent: DriveOpened[] }) {
  const { t, relativeTime } = useI18n();
  const pins = usePinActions();
  const sections = recentSections(recent, Date.now());
  return (
    <>
      <div className="files-table files-recent-table" role="table">
        <div className="files-row head" role="row">
          <span role="columnheader" />
          <span role="columnheader">{t("files.column.name")}</span>
          <span role="columnheader" className="files-col-readers">
            {t("files.column.where")}
          </span>
          <span role="columnheader" className="files-col-modified">
            {t("drive.recent.opened")}
          </span>
          <span role="columnheader" />
        </div>
        {sections.map((section) => (
          <div key={section.group} role="rowgroup" aria-label={t(dateGroupLabel[section.group])}>
            <div className="files-row files-when-row" aria-hidden="true">
              <span className="files-when">{t(dateGroupLabel[section.group])}</span>
            </div>
            {section.entries.map(({ entry, category }) => (
              <div key={entry.itemId} className="files-row" role="row">
                <span role="cell" />
                <span role="cell" className="files-name">
                  <EntryIcon category={category} />
                  <Link to={`/drive/i/${entry.itemId}`} className="files-title" title={entry.title}>
                    {entry.title}
                  </Link>
                  <span className="sr-only">{t(entryTypeLabel(category))}</span>
                  {entry.made ? (
                    <span className="files-why made">
                      <i className="files-why-grain" aria-hidden="true" />
                      {t("files.why.made")}
                    </span>
                  ) : null}
                  {pins.isPinned(entry.itemId) ? <PinMark /> : null}
                </span>
                <Where entry={entry} />
                <span role="cell" className="files-col-modified muted num">
                  {relativeTime(entry.openedAt)}
                </span>
                <span role="cell" className="files-cell-control">
                  <RecentMenu entry={entry} pins={pins} />
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
      {pins.toast}
    </>
  );
}

export function RecentPlace() {
  const { t } = useI18n();
  const shortcuts = useDriveShortcuts();
  const [kind, setKind] = useState<RecentKind>("all");
  if (shortcuts.isError) return <ErrorState error={shortcuts.error} onRetry={() => void shortcuts.refetch()} />;
  const all = shortcuts.data?.recent ?? [];
  if (!shortcuts.isPending && all.length === 0) {
    return (
      <div className="files-empty">
        <span className="empty-icon" aria-hidden="true">
          <ClockCounterClockwiseIcon size={22} weight="bold" />
        </span>
        <h2 className="files-empty-title">{t("drive.recent.empty")}</h2>
        <p className="files-empty-text">{t("drive.recent.emptyHelp")}</p>
      </div>
    );
  }
  const shown = recentSections(all, Date.now(), kind).flatMap((section) => section.entries.map(({ entry }) => entry));
  return (
    <>
      <div className="files-filters files-recent-kinds" role="group" aria-label={t("files.filter.type")}>
        {recentKinds.map((option) => (
          <button
            key={option}
            type="button"
            className={`chip${kind === option ? " on" : ""}`}
            aria-pressed={kind === option}
            onClick={() => setKind(option)}
          >
            <KindIcon kind={option} />
            {t(kindLabel[option])}
          </button>
        ))}
      </div>
      {shortcuts.isPending ? (
        <NamedTableLoading
          className="files-recent-table"
          personLabel="files.column.where"
          dateLabel="drive.recent.opened"
        />
      ) : shown.length > 0 ? (
        <RecentTable recent={shown} />
      ) : (
        <p className="sub2 files-recent-none">{t("drive.recent.noMatch")}</p>
      )}
    </>
  );
}
