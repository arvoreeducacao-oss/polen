import {
  BrowsersIcon,
  BuildingsIcon,
  CaretDownIcon,
  FlagIcon,
  FolderSimpleUserIcon,
  ShapesIcon,
  TrashIcon,
  UserIcon,
  XIcon,
  IconContext,
} from "@phosphor-icons/react";
import { ChatIcon, FolderIcon, ProjectsIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import {
  Fragment,
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Link, useLocation } from "react-router";
import { canDo, type DriveItem, type DriveItemStatus } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SelectMenu, type SelectOption } from "../../components/select-menu.tsx";
import { LoadingNote, SkeletonIcon, SkeletonText } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, driveKeys, useDriveStatus } from "../drive/api.ts";
import { DriveMoveDialog, DriveNameDialog } from "../drive/drive-dialogs.tsx";
import { RowActions } from "../drive/drive-list.tsx";
import { canDropOn, itemsToDrag, moveWithConfirmation, selectRange, toggleSelection } from "../drive/selection.ts";
import { DriveShareDialog } from "../drive/share-dialog.tsx";
import { useDriveMoveTo } from "../drive/move-to-dialog.tsx";
import { StatusPill, statusName } from "../drive/status.tsx";
import {
  CategoryIcon,
  LibraryItemMenu,
  LibraryThumb,
  categoryFilterLabel,
  categoryTypeLabel,
} from "./library-item.tsx";
import { drawnSections, useDrawnRows } from "./drawn-rows.ts";
import { folderLine } from "./folder-line.ts";
import {
  personOf,
  readersOf,
  type EntryPerson,
  type PersonColumn,
  type DateGroup,
  type EntryCategory,
  type EntryFilters,
  type EntrySection,
  type EntryStack,
  type FileEntry,
} from "./my-files.ts";
import { useMyPicture } from "../../components/company-person-avatar.tsx";
import { PersonAvatar } from "../../components/person-avatar.tsx";

const dragType = "application/x-polen-drive-items";

export function entryTypeLabel(category: EntryCategory): MessageKey {
  if (category === "conversation") return "files.type.conversation";
  if (category === "project") return "files.type.project";
  if (category === "page") return "files.type.page";
  return categoryTypeLabel[category];
}

export function entryFilterLabel(category: EntryCategory): MessageKey {
  if (category === "conversation") return "files.kind.conversation";
  if (category === "project") return "files.kind.project";
  if (category === "page") return "files.kind.page";
  if (category === "other") return "files.kind.other";
  return categoryFilterLabel[category];
}

export function EntryIcon({ category, size = 16 }: { category: EntryCategory; size?: number }) {
  let icon: ReactNode;
  if (category === "conversation") icon = <ChatIcon size={size} />;
  else if (category === "project") icon = <ProjectsIcon size={size} />;
  else if (category === "page") icon = <BrowsersIcon size={size} />;
  else icon = <CategoryIcon category={category} size={size} />;
  return (
    <span className={`files-type ${category}`} aria-hidden="true">
      <IconContext.Provider value={{ weight: "fill" }}>{icon}</IconContext.Provider>
    </span>
  );
}

export function EntryThumb({ entry }: { entry: FileEntry }) {
  if (entry.local) return <LibraryThumb item={entry.local} />;
  return (
    <div className="lib-thumb plain" aria-hidden="true">
      <EntryIcon category={entry.category} size={26} />
    </div>
  );
}

function PersonCell({ entry, column, meId }: { entry: FileEntry; column: PersonColumn; meId: string | null }) {
  const { t } = useI18n();
  const myPicture = useMyPicture();
  const person = personOf(entry, column, meId);
  if (!person) return <span className="files-editor" />;
  const name = person.you ? t("drive.owner.you") : (person.name ?? "");
  return (
    <span className="files-editor" title={name}>
      <PersonAvatar
        seed={person.you ? meId : person.id}
        name={name}
        picture={person.picture ?? (person.you ? myPicture : null)}
        className="files-avatar files-editor-avatar"
      />
      <span className="files-editor-name">{name}</span>
    </span>
  );
}

const personColumnLabel: Record<PersonColumn, MessageKey> = {
  editor: "files.column.editor",
  owner: "files.column.sharedBy",
};

function CompanyChip({ entry }: { entry: FileEntry }) {
  const { t } = useI18n();
  if (!readersOf(entry.drive)?.company) return null;
  return (
    <span className="files-vis">
      <BuildingsIcon size={13} weight="bold" aria-hidden="true" />
      {t("files.readers.company")}
    </span>
  );
}

function OriginChip({ entry }: { entry: FileEntry }) {
  const { t } = useI18n();
  if (entry.origin === "uploaded") return <span className="files-why">{t("files.why.uploaded")}</span>;
  if (entry.origin === "made") {
    return (
      <span className="files-why made">
        <i className="files-why-grain" aria-hidden="true" />
        {t("files.why.made")}
      </span>
    );
  }
  return null;
}

type DialogTarget = { open: boolean; session: number; item: DriveItem | null };

export function useDriveItemDialogs() {
  const { t } = useI18n();
  const client = useQueryClient();
  const closed: DialogTarget = { open: false, session: 0, item: null };
  const [renaming, setRenaming] = useState<DialogTarget>(closed);
  const [sharing, setSharing] = useState<DialogTarget>(closed);
  const rename = (item: DriveItem) => setRenaming((current) => ({ open: true, session: current.session + 1, item }));
  const share = (item: DriveItem) => setSharing((current) => ({ open: true, session: current.session + 1, item }));
  const moveTo = useDriveMoveTo();
  const dialogs = (
    <>
      {moveTo.dialog}
      {sharing.item ? (
        <DriveShareDialog
          key={`share-${sharing.session}`}
          open={sharing.open}
          item={sharing.item}
          onClose={() => setSharing((current) => ({ ...current, open: false }))}
        />
      ) : null}
      <DriveNameDialog
        key={`rename-${renaming.session}`}
        open={renaming.open}
        title={t("drive.renameTitle", { title: renaming.item?.title ?? "" })}
        initial={renaming.item?.title ?? ""}
        submitLabel={t("drive.save")}
        onSubmit={async (title) => {
          if (!renaming.item) return;
          await driveApi.rename(renaming.item.id, title);
          void client.invalidateQueries({ queryKey: driveKeys.all });
        }}
        onClose={() => setRenaming((current) => ({ ...current, open: false }))}
      />
    </>
  );
  return { rename, share, move: moveTo.start, dialogs };
}

type MoveQuestion = { open: boolean; folder: string; count: number; answer: (move: boolean) => void };

export type DriveDrop = ReturnType<typeof useDriveDrop>;

export function useDriveDrop() {
  const { t } = useI18n();
  const client = useQueryClient();
  const [dragging, setDragging] = useState<string[]>([]);
  const [target, setTarget] = useState<string | null>(null);
  const [failed, setFailed] = useState<"failed" | "held" | null>(null);
  const [question, setQuestion] = useState<MoveQuestion>({
    open: false,
    folder: "",
    count: 0,
    answer: () => undefined,
  });

  const start = (event: DragEvent<HTMLElement>, moving: string[]) => {
    setDragging(moving);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(dragType, JSON.stringify(moving));
  };

  const end = () => {
    setDragging([]);
    setTarget(null);
  };

  const drop = async (event: DragEvent<HTMLElement>, folder: DriveItem, onMoved: () => void) => {
    event.preventDefault();
    setTarget(null);
    const moving = dragging;
    setDragging([]);
    if (!canDropOn(folder, moving)) return;
    const outcome = await moveWithConfirmation({
      itemIds: moving,
      destination: { id: folder.id, title: folder.title },
      move: driveApi.move,
      confirm: (title) =>
        new Promise<boolean>((resolve) => {
          let answered = false;
          setQuestion({
            open: true,
            folder: title,
            count: moving.length,
            answer: (move) => {
              if (answered) return;
              answered = true;
              setQuestion((current) => ({ ...current, open: false }));
              resolve(move);
            },
          });
        }),
    });
    setFailed(outcome === "failed" || outcome === "held" ? outcome : null);
    if (outcome === "moved") {
      onMoved();
      void client.invalidateQueries({ queryKey: driveKeys.all });
    }
  };

  const targetProps = (folder: DriveItem, onMoved: () => void = () => undefined) => ({
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!canDropOn(folder, dragging)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setTarget(folder.id);
    },
    onDragLeave: () => setTarget((current) => (current === folder.id ? null : current)),
    onDrop: (event: DragEvent<HTMLElement>) => void drop(event, folder, onMoved),
  });

  const ui = (
    <>
      {failed ? (
        <div className="notice drive-notice" role="alert">
          {t(failed === "held" ? "drive.moveHeld" : "drive.moveFailed")}
        </div>
      ) : null}
      <DriveMoveDialog
        open={question.open}
        folder={question.folder}
        count={question.count}
        onAnswer={question.answer}
      />
    </>
  );

  return { target, start, end, targetProps, ui };
}

function EntryMenu({
  entry,
  onRename,
  onShare,
  onTrash,
  onMove,
}: {
  entry: FileEntry;
  onRename: (item: DriveItem) => void;
  onShare: (item: DriveItem) => void;
  onTrash: (itemIds: string[]) => Promise<boolean>;
  onMove: (item: DriveItem) => void;
}) {
  if (entry.drive) {
    return (
      <RowActions
        item={entry.drive}
        onRename={onRename}
        onShare={onShare}
        onTrash={(item) => void onTrash([item.id])}
        onMove={onMove}
      />
    );
  }
  if (entry.local) return <LibraryItemMenu item={entry.local} inDrive={false} />;
  return <span />;
}

function FolderGlyph({ folder, size }: { folder: DriveItem; size: number }) {
  return folder.teamFolder ? (
    <FolderSimpleUserIcon size={size} weight="fill" />
  ) : (
    <FolderIcon size={size} weight="fill" />
  );
}

const folderHues = ["mel", "lilac", "coral"] as const;

export function folderHue(folder: Pick<DriveItem, "id" | "teamFolder">): string {
  if (folder.teamFolder) return "sky";
  let sum = 0;
  for (const char of folder.id) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
  return folderHues[sum % folderHues.length] ?? "mel";
}

export function FolderShape({
  folder,
  big = false,
}: {
  folder: Pick<DriveItem, "id" | "teamFolder"> | null;
  big?: boolean;
}) {
  return <span className={`files-fd ${folder ? folderHue(folder) : "mel"}${big ? " big" : ""}`} aria-hidden="true" />;
}

function FolderCount({ folder }: { folder: DriveItem }) {
  return folderLine(folder, useI18n());
}

export function FolderCards({ folders, drop }: { folders: DriveItem[]; drop: DriveDrop }) {
  return (
    <div className="files-folders">
      {folders.map((folder) => (
        <Link
          key={folder.id}
          to={`/drive/f/${folder.id}`}
          className={`files-folder${drop.target === folder.id ? " drop-target" : ""}`}
          title={folder.title}
          draggable={false}
          {...drop.targetProps(folder)}
        >
          <FolderShape folder={folder} />
          <span className="files-folder-name">{folder.title}</span>
          <span className="files-folder-count">
            <FolderCount folder={folder} />
          </span>
        </Link>
      ))}
    </div>
  );
}

const dateGroupLabel: Record<DateGroup, MessageKey> = {
  today: "files.when.today",
  yesterday: "files.when.yesterday",
  week: "files.when.week",
  month: "files.when.month",
  older: "files.when.older",
};

function folderEntry(folder: DriveItem): FileEntry {
  return {
    key: `drive:${folder.id}`,
    title: folder.title,
    category: "other",
    chat: null,
    origin: null,
    updatedAt: folder.updatedAt,
    href: `/drive/f/${folder.id}`,
    local: null,
    drive: folder,
  };
}

function sectionEntries(sections: readonly EntrySection[]): FileEntry[] {
  return sections.flatMap((section) => section.stacks.flatMap((stack) => [stack.head, ...stack.copies]));
}

function fromControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("a, button, input, [role='menu']") !== null;
}

const skeletonFolders = [132, 104, 118];
const skeletonTitles = [196, 150, 220, 168, 128, 184];

export function FolderCardsSkeleton() {
  return (
    <div className="files-folders" aria-hidden="true">
      {skeletonFolders.map((width, index) => (
        <span key={index} className="files-folder">
          <span className="files-fd skeleton-fill" />
          <span className="files-folder-name">
            <SkeletonText width={width} />
          </span>
          <span className="files-folder-count">
            <SkeletonText width={64} />
          </span>
        </span>
      ))}
    </div>
  );
}

export function EntryTableSkeleton({
  showEditor,
  personColumn = "editor",
  dateLabel = "files.column.modified",
}: {
  showEditor: boolean;
  personColumn?: PersonColumn;
  dateLabel?: MessageKey;
}) {
  const { t } = useI18n();
  return (
    <div className={showEditor ? "files-table" : "files-table no-readers"} aria-hidden="true">
      <div className="files-row head">
        <span className="files-cell-control" />
        <span>{t("files.column.name")}</span>
        {showEditor ? <span className="files-col-readers">{t(personColumnLabel[personColumn])}</span> : null}
        <span className="files-col-modified">{t(dateLabel)}</span>
        <span />
      </div>
      <div role="presentation">
        <div className="files-row files-when-row">
          <span className="files-when">
            <SkeletonText width={52} />
          </span>
        </div>
        {skeletonTitles.map((width, index) => (
          <div key={index} className="files-row skeleton-row">
            <span className="files-cell-control" />
            <span className="files-name">
              <span className="files-type">
                <SkeletonIcon />
              </span>
              <span className="files-title">
                <SkeletonText width={width} />
              </span>
            </span>
            {showEditor ? (
              <span className="files-col-readers">
                <span className="files-editor">
                  <span className="files-avatar files-editor-avatar skeleton-fill" />
                  <span className="files-editor-name">
                    <SkeletonText width={44} />
                  </span>
                </span>
              </span>
            ) : null}
            <span className="files-col-modified muted num">
              <SkeletonText width={36} />
            </span>
            <span className="files-cell-control" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function NamedTableLoading({
  className,
  personLabel,
  dateLabel,
}: {
  className: string;
  personLabel: MessageKey;
  dateLabel: MessageKey;
}) {
  const { t } = useI18n();
  return (
    <>
      <LoadingNote />
      <div className={`files-table ${className}`} aria-hidden="true">
        <div className="files-row head">
          <span />
          <span>{t("files.column.name")}</span>
          <span className="files-col-readers">{t(personLabel)}</span>
          <span className="files-col-modified">{t(dateLabel)}</span>
          <span />
        </div>
        {skeletonTitles.map((width, index) => (
          <div key={index} className="files-row skeleton-row">
            <span />
            <span className="files-name">
              <span className="files-type">
                <SkeletonIcon />
              </span>
              <span className="files-title">
                <SkeletonText width={width} />
              </span>
            </span>
            <span className="files-col-readers files-where">
              <SkeletonIcon size={15} />
              <span className="files-where-label">
                <SkeletonText width={72} />
              </span>
            </span>
            <span className="files-col-modified muted num">
              <SkeletonText width={36} />
            </span>
            <span />
          </div>
        ))}
      </div>
    </>
  );
}

export function EntryTableLoading(props: Parameters<typeof EntryTableSkeleton>[0]) {
  return (
    <>
      <LoadingNote />
      <EntryTableSkeleton {...props} />
    </>
  );
}

type RowActs = {
  choose: (event: MouseEvent<HTMLInputElement>, itemId: string) => void;
  toggle: (stackKey: string) => void;
  focus: (entry: FileEntry) => void;
  dragStart: (event: DragEvent<HTMLElement>, item: DriveItem) => void;
  dragEnd: () => void;
  rename: (item: DriveItem) => void;
  share: (item: DriveItem) => void;
  move: (item: DriveItem) => void;
  trash: (itemIds: string[]) => Promise<boolean>;
};

function useSteadyActs(acts: RowActs): RowActs {
  const latest = useRef(acts);
  useLayoutEffect(() => {
    latest.current = acts;
  });
  return useMemo<RowActs>(
    () => ({
      choose: (event, itemId) => latest.current.choose(event, itemId),
      toggle: (stackKey) => latest.current.toggle(stackKey),
      focus: (entry) => latest.current.focus(entry),
      dragStart: (event, item) => latest.current.dragStart(event, item),
      dragEnd: () => latest.current.dragEnd(),
      rename: (item) => latest.current.rename(item),
      share: (item) => latest.current.share(item),
      move: (item) => latest.current.move(item),
      trash: (itemIds) => latest.current.trash(itemIds),
    }),
    [],
  );
}

function dragPropsOf(item: DriveItem, acts: RowActs) {
  if (!canDo(item.access, "move", item.kind) || item.teamFolder) return {};
  return {
    draggable: true,
    onDragStart: (event: DragEvent<HTMLElement>) => acts.dragStart(event, item),
    onDragEnd: acts.dragEnd,
  };
}

function RowCheck({ item, selected, acts }: { item: DriveItem; selected: boolean; acts: RowActs }) {
  const { t } = useI18n();
  return (
    <input
      type="checkbox"
      className="drive-check"
      aria-label={t("drive.select", { title: item.title })}
      checked={selected}
      onClick={(event) => acts.choose(event, item.id)}
      readOnly
    />
  );
}

const EntryRow = memo(function EntryRow({
  entry,
  stackKey,
  copies,
  copy,
  open,
  selected,
  focused,
  showEditor,
  personColumn,
  meId,
  acts,
}: {
  entry: FileEntry;
  stackKey: string;
  copies: number;
  copy: boolean;
  open: boolean;
  selected: boolean;
  focused: boolean | null;
  showEditor: boolean;
  personColumn: PersonColumn;
  meId: string | null;
  acts: RowActs;
}) {
  const { t, plural, relativeTime } = useI18n();
  const item = entry.drive;
  const rowClasses = ["files-row"];
  if (selected) rowClasses.push("selected");
  if (focused) rowClasses.push("focused");
  if (copy) rowClasses.push("copy");
  return (
    <div
      role="row"
      className={rowClasses.join(" ")}
      aria-selected={focused ?? undefined}
      onClick={(event) => {
        if (focused !== null && !fromControl(event.target)) acts.focus(entry);
      }}
      {...(item ? dragPropsOf(item, acts) : {})}
    >
      <span role="cell" className="files-cell-control">
        {item ? <RowCheck item={item} selected={selected} acts={acts} /> : null}
      </span>
      <span role="cell" className="files-name">
        <EntryIcon category={entry.category} />
        <Link to={entry.href} className="files-title" title={entry.title} draggable={false}>
          {entry.title}
        </Link>
        {item?.held ? <span className="tag drive-held-tag">{t("drive.held.tag")}</span> : null}
        {item?.status ? <StatusPill status={item.status} label={item.statusLabel} /> : null}
        <OriginChip entry={entry} />
        <CompanyChip entry={entry} />
        {copies > 0 ? (
          <button
            type="button"
            className={`files-copies${open ? " open" : ""}`}
            aria-expanded={open}
            aria-label={plural(open ? "files.copies.hide" : "files.copies.show", copies)}
            onClick={() => acts.toggle(stackKey)}
          >
            +{copies}
            <CaretDownIcon size={11} aria-hidden="true" />
          </button>
        ) : null}
        <span className="sr-only">{t(entryTypeLabel(entry.category))}</span>
      </span>
      {showEditor ? (
        <span role="cell" className="files-col-readers">
          <PersonCell entry={entry} column={personColumn} meId={meId} />
        </span>
      ) : null}
      <span role="cell" className="files-col-modified muted num">
        {relativeTime(entry.updatedAt)}
      </span>
      <span role="cell" className="files-cell-control">
        <EntryMenu entry={entry} onRename={acts.rename} onShare={acts.share} onTrash={acts.trash} onMove={acts.move} />
      </span>
    </div>
  );
});

export function EntryTable({
  sections,
  folders = [],
  showEditor,
  personColumn = "editor",
  dateLabel = "files.column.modified",
  onTrash,
  drop,
  focusedKey = null,
  onFocus,
}: {
  sections: EntrySection[];
  folders?: DriveItem[];
  showEditor: boolean;
  personColumn?: PersonColumn;
  dateLabel?: MessageKey;
  onTrash: (itemIds: string[]) => Promise<boolean>;
  drop: DriveDrop;
  focusedKey?: string | null;
  onFocus?: (entry: FileEntry) => void;
}) {
  const { t, plural, relativeTime } = useI18n();
  const dialogs = useDriveItemDialogs();
  const status = useDriveStatus();
  const meId = status.data?.state === "ready" ? status.data.person.id : null;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const { pathname, search } = useLocation();
  const shownStacks = sections.flatMap((section) => section.stacks);
  const { rows, end } = useDrawnRows(`${pathname}${search}`, folders.length + shownStacks.length);
  const shown = shownStacks.flatMap((stack) =>
    opened.has(stack.head.key) ? [stack.head, ...stack.copies] : [stack.head],
  );
  const driveItems = [...folders, ...sectionEntries(sections).flatMap((entry) => (entry.drive ? [entry.drive] : []))];
  const order = [
    ...folders.map((folder) => folder.id),
    ...shown.flatMap((entry) => (entry.drive ? [entry.drive.id] : [])),
  ];
  const selectable = new Map<string, DriveItem>(driveItems.map((item): [string, DriveItem] => [item.id, item]));
  const allSelected = order.length > 0 && order.every((id) => selected.has(id));
  const selectedItems = [...selected].map((id) => selectable.get(id)).filter((item) => item !== undefined);
  const canTrashSelection =
    selectedItems.length > 0 && selectedItems.every((item) => canDo(item.access, "delete", item.kind) && !item.held);
  const classes = ["files-table"];
  if (!showEditor) classes.push("no-readers");
  if (order.length === 0) classes.push("no-select");
  if (selected.size > 0) classes.push("selecting");

  const acts = useSteadyActs({
    choose: (event, itemId) => {
      setSelected((current) =>
        event.shiftKey ? selectRange(order, current, anchor, itemId) : toggleSelection(current, itemId),
      );
      setAnchor(itemId);
    },
    toggle: (key) =>
      setOpened((current) => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    focus: (entry) => onFocus?.(entry),
    dragStart: (event, item) => drop.start(event, itemsToDrag(selected, item.id)),
    dragEnd: drop.end,
    rename: dialogs.rename,
    share: dialogs.share,
    move: dialogs.move,
    trash: onTrash,
  });

  const row = (entry: FileEntry, stack: EntryStack, copy: boolean) => (
    <EntryRow
      key={entry.key}
      entry={entry}
      stackKey={stack.head.key}
      copies={copy ? 0 : stack.copies.length}
      copy={copy}
      open={opened.has(stack.head.key)}
      selected={entry.drive !== null && selected.has(entry.drive.id)}
      focused={onFocus ? focusedKey === entry.key : null}
      showEditor={showEditor}
      personColumn={personColumn}
      meId={meId}
      acts={acts}
    />
  );

  return (
    <>
      {drop.ui}
      <div className={classes.join(" ")} role="table" aria-describedby="files-drag-hint">
        <div className="files-row head" role="row">
          <span role="columnheader" className="files-cell-control">
            {order.length > 0 ? (
              <input
                type="checkbox"
                className="drive-check"
                aria-label={t("drive.selectAll")}
                checked={allSelected}
                onChange={() => setSelected(allSelected ? new Set() : new Set(order))}
              />
            ) : null}
          </span>
          <span role="columnheader">{t("files.column.name")}</span>
          {showEditor ? (
            <span role="columnheader" className="files-col-readers">
              {t(personColumnLabel[personColumn])}
            </span>
          ) : null}
          <span role="columnheader" className="files-col-modified">
            {t(dateLabel)}
          </span>
          <span role="columnheader" />
        </div>
        {folders.length > 0 ? (
          <div role="rowgroup" aria-label={t("files.folders")}>
            <div className="files-row files-when-row" aria-hidden="true">
              <span className="files-when">{t("files.folders")}</span>
            </div>
            {folders.slice(0, rows).map((folder) => (
              <div
                key={folder.id}
                role="row"
                className={`files-row${selected.has(folder.id) ? " selected" : ""}${drop.target === folder.id ? " drop-target" : ""}`}
                {...dragPropsOf(folder, acts)}
                {...drop.targetProps(folder, () => setSelected(new Set()))}
              >
                <span role="cell" className="files-cell-control">
                  <RowCheck item={folder} selected={selected.has(folder.id)} acts={acts} />
                </span>
                <span role="cell" className="files-name">
                  <span className="files-folder-icon" aria-hidden="true">
                    <FolderGlyph folder={folder} size={18} />
                  </span>
                  <Link to={`/drive/f/${folder.id}`} className="files-title" title={folder.title} draggable={false}>
                    {folder.title}
                  </Link>
                  <span className="sr-only">{t("drive.kind.folder")}</span>
                </span>
                {showEditor ? (
                  <span role="cell" className="files-col-readers">
                    <PersonCell entry={folderEntry(folder)} column={personColumn} meId={meId} />
                  </span>
                ) : null}
                <span role="cell" className="files-col-modified muted num">
                  {relativeTime(folder.updatedAt)}
                </span>
                <span role="cell" className="files-cell-control">
                  <RowActions
                    item={folder}
                    onRename={dialogs.rename}
                    onShare={dialogs.share}
                    onTrash={(item) => void onTrash([item.id])}
                    onMove={dialogs.move}
                  />
                </span>
              </div>
            ))}
          </div>
        ) : null}
        {drawnSections(sections, rows - folders.length).map((section) => (
          <div key={section.group} role="rowgroup" aria-label={t(dateGroupLabel[section.group])}>
            <div className="files-row files-when-row" aria-hidden="true">
              <span className="files-when">{t(dateGroupLabel[section.group])}</span>
            </div>
            {section.stacks.map((stack) => (
              <Fragment key={stack.head.key}>
                {row(stack.head, stack, false)}
                {opened.has(stack.head.key) ? stack.copies.map((entry) => row(entry, stack, true)) : null}
              </Fragment>
            ))}
          </div>
        ))}
      </div>
      <div ref={end} aria-hidden="true" />
      <p id="files-drag-hint" className="sr-only">
        {t("drive.dragHint")}
      </p>
      {selected.size > 0 ? (
        <div className="drive-selection-bar" role="status">
          <span className="drive-selection-count num">{plural("drive.selected", selected.size)}</span>
          <span className="drive-selection-hint">{t("drive.dragHint")}</span>
          {canTrashSelection ? (
            <button
              className="drive-selection-action"
              onClick={() =>
                void onTrash(selectedItems.map((item) => item.id)).then((done) => {
                  if (done) setSelected(new Set());
                })
              }
            >
              <TrashIcon size={15} />
              {t("drive.trash.move")}
            </button>
          ) : null}
          <button className="ib" aria-label={t("drive.clearSelection")} onClick={() => setSelected(new Set())}>
            <XIcon size={16} />
          </button>
        </div>
      ) : null}
      {dialogs.dialogs}
    </>
  );
}

function FilterChip({
  label,
  icon,
  value,
  options,
  onChange,
}: {
  label: string;
  icon: ReactNode;
  value: string;
  options: SelectOption<string>[];
  onChange: (value: string) => void;
}) {
  return (
    <SelectMenu
      className={`chip lib-select files-filter${value ? " on" : ""}`}
      label={label}
      value={value}
      groups={[{ options }]}
      onChange={onChange}
      renderTrigger={(selected) => (
        <>
          {icon}
          <span className="lib-select-label">{value ? (selected?.label ?? label) : label}</span>
          <CaretDownIcon size={12} />
        </>
      )}
    />
  );
}

export function EntryFilters({
  filters,
  categories,
  statuses = [],
  people = [],
  personColumn = "editor",
  onChange,
}: {
  filters: EntryFilters;
  categories: EntryCategory[];
  statuses?: DriveItemStatus[];
  people?: EntryPerson[];
  personColumn?: PersonColumn;
  onChange: (filters: EntryFilters) => void;
}) {
  const { t } = useI18n();
  const personLabel = t(personColumnLabel[personColumn]);
  return (
    <div className="files-filters" role="group" aria-label={t("files.filter")}>
      {statuses.length > 0 ? (
        <FilterChip
          label={t("files.filter.status")}
          icon={<FlagIcon size={15} weight="bold" />}
          value={filters.status ?? ""}
          options={[
            { value: "", label: t("files.status.any") },
            ...statuses.map((status) => ({ value: status, label: t(statusName[status]) })),
          ]}
          onChange={(value) => onChange({ ...filters, status: statuses.find((status) => status === value) ?? null })}
        />
      ) : null}
      {categories.length > 1 ? (
        <FilterChip
          label={t("files.filter.type")}
          icon={<ShapesIcon size={15} weight="bold" />}
          value={filters.category ?? ""}
          options={[
            { value: "", label: t("files.kind.all") },
            ...categories.map((category) => ({ value: category, label: t(entryFilterLabel(category)) })),
          ]}
          onChange={(value) =>
            onChange({ ...filters, category: categories.find((category) => category === value) ?? null })
          }
        />
      ) : null}
      {people.length > 0 ? (
        <FilterChip
          label={personLabel}
          icon={<UserIcon size={15} weight="bold" />}
          value={filters.person ?? ""}
          options={[
            { value: "", label: t("files.person.any") },
            ...people.map((person) => ({
              value: person.id,
              label: person.you ? t("drive.owner.you") : (person.name ?? ""),
            })),
          ]}
          onChange={(value) => onChange({ ...filters, person: value || null })}
        />
      ) : null}
    </div>
  );
}
