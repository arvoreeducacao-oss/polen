import { createExtension, defaultBlockSpecs } from "@blocknote/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { TableHandlesExtension } from "@blocknote/core/extensions";
import {
  createReactStyleSpec,
  TableHandle,
  TableHandleMenu,
  useBlockNoteEditor,
  useComponentsContext,
  useExtension,
  useExtensionState,
  usePortalElement,
  type TableHandleProps,
} from "@blocknote/react";
import {
  ArrowLineLeftIcon,
  ArrowLineRightIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  DotsSixVerticalIcon,
  DotsThreeIcon,
  HashIcon,
  MinusIcon,
  PlusIcon,
  TextAaIcon,
  XIcon,
  type Icon,
} from "@phosphor-icons/react";
import {
  ArrowsClockwiseIcon,
  ArrowsInSimpleIcon,
  CalendarBlankIcon,
  CaretCircleDownIcon,
  CheckSquareIcon,
  EyeIcon,
  FolderIcon,
  IdentificationBadgeIcon,
  LinkIcon,
  PencilSimpleIcon,
  PictureIcon,
  SearchIcon,
  TrashIcon,
  UploadSimpleIcon,
  UserIcon,
  UserMinusIcon,
  WarningCircleIcon,
} from "../../../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  cellChecked,
  cellDate,
  cellImage,
  cellOptionId,
  checkCell,
  columnCheckCount,
  columnSum,
  dateCell,
  isSafeDocumentLink,
  normalizeTypedTable,
  parseCellDate,
  columnName,
  columnOptionUse,
  columnOptions,
  columnTypeOf,
  documentCellContent,
  documentInlineText,
  documentOptionColors,
  hasTypedColumns,
  imageCell,
  imageStyleKey,
  maxColumnOptionLabel,
  maxColumnOptions,
  polenFileIdOf,
  polenFileUrl,
  newOptionId,
  nextOptionColor,
  optionCell,
  optionOfStyle,
  retypeColumn,
  setColumnOptions,
  type DocumentColumnOption,
  type DocumentColumnType,
  type DocumentInline,
  type DocumentOptionColor,
  type DocumentTable,
} from "@polen/shared";
import { PersonAvatar } from "../../../../components/person-avatar.tsx";
import { useI18n } from "../../../../lib/i18n.tsx";
import { useDriveStatus } from "../../../drive/api.ts";
import {
  EditableImageError,
  ImageFromFiles,
  useEditableImageSource,
  editableImagesKey,
  uploadEditableImage,
  type EditableImageProblem,
} from "../images.tsx";
import { idCellsExtension } from "./id-cells.ts";
import { setTableColumns, tableColumnCellsExtension, tableColumnsOf } from "./table-column-cells.ts";
import { mentionCandidates, type MentionCandidate } from "./mention.tsx";
import { cellPeople, toggledPerson, type CellPerson } from "./person-cell-people.ts";
import { tableRowIdsExtension } from "./table-row-ids.ts";
import { withRows } from "./table-view.ts";

const nativeTable = defaultBlockSpecs.table;

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function formatCellDate(isoDate: string, locale: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const sameYear = isoDate.slice(0, 4) === todayIso().slice(0, 4);
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(date);
}

function DateLabel({
  value,
  contentRef,
}: {
  value: string | undefined;
  contentRef: (element: HTMLElement | null) => void;
}) {
  const { locale, t } = useI18n();
  const date = parseCellDate(value ?? "");
  const late = date !== null && date < todayIso();
  return (
    <span className={`document-date${late ? " late" : ""}`}>
      {late ? <WarningCircleIcon size={14} weight="bold" aria-label={t("work.document.date.late")} /> : null}
      <span className="document-date-label" contentEditable={false} aria-hidden="true">
        {date ? formatCellDate(date, locale) : value}
      </span>
      <span className="document-cell-raw" ref={contentRef} />
    </span>
  );
}

export const dateStyleSpec = createReactStyleSpec(
  { type: "date", propSchema: "string" },
  { render: ({ value, contentRef }) => <DateLabel value={value} contentRef={contentRef} /> },
);

export const checkStyleSpec = createReactStyleSpec(
  { type: "check", propSchema: "string" },
  {
    render: ({ value, contentRef }) => (
      <span className={`document-check${value === "1" ? " on" : ""}`}>
        <span className="document-check-box" contentEditable={false} aria-hidden="true">
          {value === "1" ? <CheckIcon size={12} weight="bold" /> : null}
        </span>
        <span className="document-cell-raw" ref={contentRef} />
      </span>
    ),
  },
);

function cellImageId(value: string | undefined): string | null {
  return value ? polenFileIdOf(polenFileUrl(value)) : null;
}

function ImageCellContent({
  value,
  contentRef,
}: {
  value?: string;
  contentRef: (element: HTMLElement | null) => void;
}) {
  const imageSource = useEditableImageSource();
  const fileId = cellImageId(value);
  return (
    <span className="document-image-cell">
      {fileId ? (
        <img
          className="document-image-thumb"
          src={imageSource(fileId)}
          alt=""
          draggable={false}
          contentEditable={false}
        />
      ) : null}
      <span className="document-cell-raw" ref={contentRef} />
    </span>
  );
}

export const imageStyleSpec = createReactStyleSpec(
  { type: imageStyleKey, propSchema: "string" },
  {
    render: ({ value, contentRef }) => <ImageCellContent value={value} contentRef={contentRef} />,
  },
);

const tableStructure = createExtension({
  key: "table-structure",
  tiptapExtensions: [tableRowIdsExtension, tableColumnCellsExtension, idCellsExtension],
});

export const typedTableSpec = {
  ...nativeTable,
  extensions: [...(nativeTable.extensions ?? []), tableStructure],
  config: {
    ...nativeTable.config,
    propSchema: { ...nativeTable.config.propSchema, columns: { default: "" }, rows: { default: "" } },
  },
  implementation: {
    ...nativeTable.implementation,
    node: nativeTable.implementation.node.extend({
      addAttributes() {
        return { ...this.parent?.(), columns: { default: "" }, rows: { default: "" } };
      },
    }),
  },
} as unknown as typeof nativeTable;

export const optionStyleSpec = createReactStyleSpec(
  { type: "option", propSchema: "string" },
  {
    render: ({ value, contentRef }) => (
      <span className={`document-option opt-${optionOfStyle(value)?.color ?? "gray"}`} ref={contentRef} />
    ),
  },
);

type EditorTableBlock = { id: string; type: string; props: Record<string, unknown>; content: unknown };
type AnyEditor = {
  readonly document: unknown[];
  readonly prosemirrorState: { readonly doc: ProseMirrorNode };
  transact<T>(callback: (tr: Transaction) => T): T;
  getBlock(blockIdentifier: string): unknown;
  updateBlock(blockToUpdate: string, update: never): unknown;
  onChange(callback: () => void): () => void;
};

function tableOf(editor: AnyEditor, block: EditorTableBlock): DocumentTable {
  return {
    ...(block.content as DocumentTable),
    columns: tableColumnsOf(editor.prosemirrorState.doc).get(block.id),
  };
}

function tableBlock(editor: AnyEditor, blockId: string): EditorTableBlock | null {
  const block = editor.getBlock(blockId) as EditorTableBlock | undefined;
  return block?.type === "table" ? block : null;
}

function writeTable(editor: AnyEditor, blockId: string, table: DocumentTable): void {
  const { columns, ...content } = table;
  editor.transact((tr) => {
    editor.updateBlock(blockId, { content } as never);
    setTableColumns(tr, blockId, columns);
  });
}

function changeTable(editor: AnyEditor, blockId: string, change: (table: DocumentTable) => DocumentTable): void {
  const block = tableBlock(editor, blockId);
  if (block) writeTable(editor, blockId, change(tableOf(editor, block)));
}

function withCell(table: DocumentTable, row: number, column: number, content: DocumentInline[]): DocumentTable {
  return {
    ...table,
    rows: table.rows.map((line, rowIndex) =>
      rowIndex !== row
        ? line
        : {
            ...line,
            cells: line.cells.map((cell, cellIndex) =>
              cellIndex !== column ? cell : Array.isArray(cell) ? content : { ...cell, content },
            ),
          },
    ),
  };
}

function walkTables(blocks: unknown[], visit: (block: EditorTableBlock) => void): void {
  for (const block of blocks as (EditorTableBlock & { children?: unknown[] })[]) {
    if (block.type === "table") visit(block);
    if (block.children?.length) walkTables(block.children, visit);
  }
}

export function onlyRemoteChanges(changes: readonly { source: { type: string } }[]): boolean {
  return changes.length > 0 && changes.every((change) => change.source.type === "yjs-remote");
}

export function alignEditorColumns(editor: AnyEditor): boolean {
  const unsettled: { blockId: string; settled: DocumentTable }[] = [];
  walkTables(editor.document, (block) => {
    const table = tableOf(editor, block);
    if (!table.columns) return;
    const settled = normalizeTypedTable(table);
    if (JSON.stringify(settled.rows) !== JSON.stringify(table.rows)) unsettled.push({ blockId: block.id, settled });
  });
  if (unsettled.length === 0) return false;
  editor.transact((tr) => {
    for (const { blockId, settled } of unsettled) writeTable(editor, blockId, settled);
    tr.setMeta("addToHistory", false);
  });
  return true;
}

export function toggleCheckCell(editor: AnyEditor, target: CellTarget): boolean {
  const block = tableBlock(editor, target.blockId);
  if (!block || columnTypeOf(tableOf(editor, block), target.column) !== "checkbox") return false;
  changeTable(editor, target.blockId, (latest) => {
    const cell = latest.rows[target.row]?.cells[target.column];
    const checked = cell ? cellChecked(documentCellContent(cell)) : null;
    return withCell(latest, target.row, target.column, checkCell(!checked));
  });
  return true;
}

const typeIcons: Record<DocumentColumnType, Icon> = {
  text: TextAaIcon,
  option: CaretCircleDownIcon,
  person: UserIcon,
  date: CalendarBlankIcon,
  checkbox: CheckSquareIcon,
  number: HashIcon,
  link: LinkIcon,
  image: PictureIcon,
  id: IdentificationBadgeIcon,
};

const typeLabels = {
  text: "work.document.column.type.text",
  option: "work.document.column.type.option",
  person: "work.document.column.type.person",
  date: "work.document.column.type.date",
  checkbox: "work.document.column.type.checkbox",
  number: "work.document.column.type.number",
  link: "work.document.column.type.link",
  image: "work.document.column.type.image",
  id: "work.document.column.type.id",
} as const;

const colorLabels: Record<DocumentOptionColor, `work.document.color.${DocumentOptionColor}`> = {
  gray: "work.document.color.gray",
  honey: "work.document.color.honey",
  water: "work.document.color.water",
  sky: "work.document.color.sky",
  lilac: "work.document.color.lilac",
  coral: "work.document.color.coral",
  rose: "work.document.color.rose",
  ruby: "work.document.color.ruby",
};

export type CellTarget = {
  blockId: string;
  row: number;
  column: number;
  anchor: HTMLElement;
  edit: boolean;
  view?: boolean;
  query?: string;
};

function useTableHandle(): { block: EditorTableBlock | undefined; column: number | undefined } {
  return useExtensionState(TableHandlesExtension, {
    selector: (state) => ({
      block: state?.block as EditorTableBlock | undefined,
      column: state?.colIndex,
    }),
  });
}

function ColumnTypeMenu({ blockId, column, table }: { blockId: string; column: number; table: DocumentTable }) {
  const components = useComponentsContext();
  const editor = useBlockNoteEditor();
  const portal = usePortalElement();
  const { t } = useI18n();
  if (!components) return null;
  const current = columnTypeOf(table, column);
  const CurrentIcon = typeIcons[current];
  return (
    <components.Generic.Menu.Root position="right" sub portalElement={portal ?? null}>
      <components.Generic.Menu.Trigger sub>
        <components.Generic.Menu.Item
          className="bn-menu-item document-column-type"
          subTrigger
          icon={<CurrentIcon size={16} />}
        >
          <span>{t("work.document.column.type")}</span>
          <span className="document-column-current">{t(typeLabels[current])}</span>
        </components.Generic.Menu.Item>
      </components.Generic.Menu.Trigger>
      <components.Generic.Menu.Dropdown sub className="bn-menu-dropdown document-column-types">
        <components.Generic.Menu.Label>{t("work.document.column.typeMenu")}</components.Generic.Menu.Label>
        {(Object.keys(typeIcons) as DocumentColumnType[]).map((type) => {
          const TypeIcon = typeIcons[type];
          return (
            <components.Generic.Menu.Item
              key={type}
              className="bn-menu-item"
              icon={<TypeIcon size={16} />}
              checked={current === type}
              onClick={() => changeTable(editor, blockId, (latest) => retypeColumn(latest, column, type))}
            >
              <span className="document-column-type-name">
                {t(typeLabels[type])}
                {type === "text" && current === "option" ? (
                  <span className="document-column-type-hint">{t("work.document.column.optionsBecomeText")}</span>
                ) : null}
              </span>
            </components.Generic.Menu.Item>
          );
        })}
      </components.Generic.Menu.Dropdown>
    </components.Generic.Menu.Root>
  );
}

function headerCell(host: HTMLElement | null, blockId: string, column: number): HTMLElement | null {
  const table = host?.querySelector<HTMLTableElement>(`[data-id="${CSS.escape(blockId)}"] table`);
  return (table?.rows[0]?.cells[column] as HTMLElement | undefined) ?? null;
}

function ColumnMenu({
  host,
  onEditOptions,
}: {
  host: RefObject<HTMLElement | null>;
  onEditOptions: (target: CellTarget) => void;
}) {
  const components = useComponentsContext();
  const editor = useBlockNoteEditor();
  const handles = useExtension(TableHandlesExtension);
  const { block, column } = useTableHandle();
  const { t } = useI18n();
  if (!components || !block || column === undefined) return <TableHandleMenu orientation="column" />;
  const table = tableOf(editor, block);
  const addColumn = (side: "left" | "right") => handles.addRowOrColumn(column, { orientation: "column", side });
  const removeColumn = () => handles.removeRowOrColumn(column, "column");
  return (
    <TableHandleMenu orientation="column">
      <ColumnTypeMenu blockId={block.id} column={column} table={table} />
      {columnTypeOf(table, column) === "option" ? (
        <components.Generic.Menu.Item
          className="bn-menu-item"
          icon={<PencilSimpleIcon size={16} />}
          onClick={() => {
            const anchor = headerCell(host.current, block.id, column);
            if (anchor) onEditOptions({ blockId: block.id, row: 0, column, anchor, edit: true });
          }}
        >
          {t("work.document.column.editOptions")}
        </components.Generic.Menu.Item>
      ) : null}
      <div className="document-menu-separator" role="separator" />
      <components.Generic.Menu.Item
        className="bn-menu-item"
        icon={<ArrowLineLeftIcon size={16} />}
        onClick={() => addColumn("left")}
      >
        {t("work.document.column.addLeft")}
      </components.Generic.Menu.Item>
      <components.Generic.Menu.Item
        className="bn-menu-item"
        icon={<ArrowLineRightIcon size={16} />}
        onClick={() => addColumn("right")}
      >
        {t("work.document.column.addRight")}
      </components.Generic.Menu.Item>
      <components.Generic.Menu.Item
        className="bn-menu-item document-column-delete"
        icon={<TrashIcon size={16} />}
        onClick={removeColumn}
      >
        {t("work.document.column.delete")}
      </components.Generic.Menu.Item>
    </TableHandleMenu>
  );
}

export function typedTableHandle(host: RefObject<HTMLElement | null>, onEditOptions: (target: CellTarget) => void) {
  const Menu = (props: { orientation: "row" | "column" }) =>
    props.orientation === "column" ? (
      <ColumnMenu host={host} onEditOptions={onEditOptions} />
    ) : (
      <TableHandleMenu orientation={props.orientation} />
    );
  return function TypedTableHandle(props: TableHandleProps) {
    return <TableHandle {...props} tableHandleMenu={Menu as never} />;
  };
}

export function typedCellAt(editor: AnyEditor, element: EventTarget | null): CellTarget | null {
  if (!(element instanceof Element)) return null;
  const cell = element.closest<HTMLTableCellElement>("td, th");
  const blockId = cell?.closest<HTMLElement>("[data-id]")?.dataset.id;
  if (!cell || !blockId) return null;
  const block = tableBlock(editor, blockId);
  if (!block) return null;
  const table = tableOf(editor, block);
  const row = (cell.parentElement as HTMLTableRowElement).rowIndex;
  const column = cell.cellIndex;
  const type = columnTypeOf(table, column);
  if (row < (table.headerRows ?? 0) || type === "text" || type === "number" || type === "id") return null;
  if (type === "link" && element.closest("a")) return null;
  const view = type === "image" && element.closest(".document-image-thumb") !== null;
  return { blockId, row, column, anchor: cell, edit: false, view };
}

export function personCellAt(editor: AnyEditor, element: EventTarget | null): CellTarget | null {
  const target = typedCellAt(editor, element);
  const block = target ? tableBlock(editor, target.blockId) : undefined;
  return target && block && columnTypeOf(tableOf(editor, block), target.column) === "person" ? target : null;
}

function usePlacement(anchor: HTMLElement, panel: RefObject<HTMLElement | null>) {
  const [place, setPlace] = useState({ top: 0, left: 0 });
  useLayoutEffect(() => {
    const update = () => {
      const rect = anchor.getBoundingClientRect();
      const width = panel.current?.offsetWidth ?? 280;
      const height = panel.current?.offsetHeight ?? 0;
      const below = rect.bottom + 4;
      const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 4) : below;
      setPlace({ top, left: Math.max(8, Math.min(rect.left - 2, window.innerWidth - width - 8)) });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, panel]);
  return place;
}

function Popover({
  anchor,
  className,
  label,
  onClose,
  children,
}: {
  anchor: HTMLElement;
  className: string;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const place = usePlacement(anchor, panel);
  useEffect(() => {
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || anchor.contains(target)) return;
      if ((target as Element).closest?.(".document-cell-popover")) return;
      onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", escape);
    };
  }, [anchor, onClose]);
  const outline = anchor.getBoundingClientRect();
  return createPortal(
    <>
      <span
        className="document-cell-outline"
        aria-hidden="true"
        style={{ top: outline.top, left: outline.left, width: outline.width, height: outline.height }}
      />
      <div
        ref={panel}
        className={`document-cell-popover ${className}`}
        role="dialog"
        aria-label={label}
        style={{ top: place.top, left: place.left }}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}

function OptionChip({ option }: { option: Pick<DocumentColumnOption, "label" | "color"> }) {
  return <span className={`document-option opt-${option.color}`}>{option.label}</span>;
}

function NewOption({ onAdd }: { onAdd: (label: string) => void }) {
  const { t } = useI18n();
  const [typing, setTyping] = useState(false);
  const [label, setLabel] = useState("");
  if (!typing) {
    return (
      <button type="button" className="document-cell-row" onClick={() => setTyping(true)}>
        <PlusIcon size={16} />
        {t("work.document.option.add")}
      </button>
    );
  }
  return (
    <form
      className="document-cell-row document-option-new"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = label.trim();
        if (trimmed) onAdd(trimmed);
        setLabel("");
        setTyping(false);
      }}
    >
      <PlusIcon size={16} />
      <input
        autoFocus
        value={label}
        maxLength={maxColumnOptionLabel}
        placeholder={t("work.document.option.name")}
        aria-label={t("work.document.option.name")}
        onChange={(event) => setLabel(event.target.value)}
        onBlur={() => {
          if (!label.trim()) setTyping(false);
        }}
      />
    </form>
  );
}

function OptionPicker({
  editor,
  target,
  table,
  onEdit,
  onClose,
}: {
  editor: AnyEditor;
  target: CellTarget;
  table: DocumentTable;
  onEdit: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const options = columnOptions(table, target.column);
  const cell = table.rows[target.row]?.cells[target.column];
  const chosen = cell ? cellOptionId(documentCellContent(cell)) : null;
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      options.findIndex((option) => option.id === chosen),
    ),
  );
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => list.current?.focus(), []);
  const choose = (option: DocumentColumnOption) => {
    changeTable(editor, target.blockId, (latest) =>
      withCell(latest, target.row, target.column, option.id === chosen ? [] : optionCell(option)),
    );
    onClose();
  };
  const add = (label: string) => {
    changeTable(editor, target.blockId, (latest) => {
      const known = columnOptions(latest, target.column);
      const existing = known.find((option) => option.label.toLowerCase() === label.toLowerCase());
      if (existing) return withCell(latest, target.row, target.column, optionCell(existing));
      if (known.length >= maxColumnOptions) return latest;
      const option = { id: newOptionId(new Set(known.map((item) => item.id))), label, color: nextOptionColor(known) };
      return withCell(
        setColumnOptions(latest, target.column, [...known, option]),
        target.row,
        target.column,
        optionCell(option),
      );
    });
    onClose();
  };
  return (
    <>
      <div
        ref={list}
        className="document-cell-list"
        role="listbox"
        tabIndex={0}
        aria-label={t("work.document.option.list", { column: columnName(table, target.column) })}
        aria-activedescendant={options[active] ? `document-option-${options[active].id}` : undefined}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") setActive((index) => Math.min(options.length - 1, index + 1));
          else if (event.key === "ArrowUp") setActive((index) => Math.max(0, index - 1));
          else if (event.key === "Enter" && options[active]) choose(options[active]);
          else return;
          event.preventDefault();
        }}
      >
        {options.map((option, index) => (
          <div
            key={option.id}
            id={`document-option-${option.id}`}
            role="option"
            aria-selected={option.id === chosen}
            className={`document-cell-row${index === active ? " on" : ""}`}
            onMouseEnter={() => setActive(index)}
            onClick={() => choose(option)}
          >
            <OptionChip option={option} />
            <span className="document-cell-space" />
            {option.id === chosen ? <CheckIcon size={16} className="document-cell-check" /> : null}
            <button
              type="button"
              className="document-cell-icon"
              aria-label={t("work.document.option.more", { option: option.label })}
              title={t("work.document.option.more", { option: option.label })}
              onClick={(event) => {
                event.stopPropagation();
                onEdit();
              }}
            >
              <DotsThreeIcon size={16} />
            </button>
          </div>
        ))}
      </div>
      {options.length < maxColumnOptions ? <NewOption onAdd={add} /> : null}
      <div className="document-cell-sep" />
      <button type="button" className="document-cell-row" onClick={onEdit}>
        <PencilSimpleIcon size={16} />
        {t("work.document.column.editOptions")}
      </button>
    </>
  );
}

function ColorMenu({ option, onPick }: { option: DocumentColumnOption; onPick: (color: DocumentOptionColor) => void }) {
  const { t } = useI18n();
  return (
    <div
      className="document-color-menu"
      role="group"
      aria-label={t("work.document.option.colorOf", { option: option.label })}
    >
      <div className="document-cell-label">{t("work.document.option.color")}</div>
      <div className="document-color-grid">
        {documentOptionColors.map((color) => (
          <button
            key={color}
            type="button"
            className={`document-color${option.color === color ? " on" : ""}`}
            aria-pressed={option.color === color}
            onClick={() => onPick(color)}
          >
            <b className={`opt-${color}`}>Aa</b>
            {t(colorLabels[color])}
          </button>
        ))}
      </div>
    </div>
  );
}

function OptionEditor({ editor, target, table }: { editor: AnyEditor; target: CellTarget; table: DocumentTable }) {
  const { t, plural } = useI18n();
  const options = columnOptions(table, target.column);
  const use = useMemo(() => columnOptionUse(table, target.column), [table, target.column]);
  const [coloring, setColoring] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const save = (next: DocumentColumnOption[]) =>
    changeTable(editor, target.blockId, (latest) => setColumnOptions(latest, target.column, next));
  const update = (id: string, change: Partial<DocumentColumnOption>) =>
    save(options.map((option) => (option.id === id ? { ...option, ...change } : option)));
  const move = (from: string, to: string) => {
    const next = [...options];
    const fromIndex = next.findIndex((option) => option.id === from);
    const toIndex = next.findIndex((option) => option.id === to);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const [moved] = next.splice(fromIndex, 1);
    if (moved) next.splice(toIndex, 0, moved);
    save(next);
  };
  const add = (label: string) => {
    if (options.some((option) => option.label.toLowerCase() === label.toLowerCase())) return;
    save([
      ...options,
      { id: newOptionId(new Set(options.map((option) => option.id))), label, color: nextOptionColor(options) },
    ]);
  };
  const colored = options.find((option) => option.id === coloring);
  return (
    <>
      <div className="document-cell-label">
        {t("work.document.option.list", { column: columnName(table, target.column) })}
      </div>
      <ul className="document-option-rows">
        {options.map((option) => (
          <li
            key={option.id}
            className={`document-cell-row document-option-row${coloring === option.id ? " on" : ""}`}
            draggable={dragging === option.id}
            onDragOver={(event) => {
              if (dragging) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging) move(dragging, option.id);
              setDragging(null);
            }}
            onDragEnd={() => setDragging(null)}
          >
            <span
              className="document-cell-icon document-option-grip"
              role="img"
              aria-label={t("work.document.option.reorder", { option: option.label })}
              title={t("work.document.option.reorder", { option: option.label })}
              onPointerDown={() => setDragging(option.id)}
            >
              <DotsSixVerticalIcon size={16} />
            </span>
            <button
              type="button"
              className={`document-option-dot opt-${option.color}`}
              aria-label={t("work.document.option.colorOf", { option: option.label })}
              aria-expanded={coloring === option.id}
              onClick={() => setColoring((open) => (open === option.id ? null : option.id))}
            />
            <span className="document-option-text">
              <input
                className="document-option-name"
                defaultValue={option.label}
                maxLength={maxColumnOptionLabel}
                aria-label={t("work.document.option.name")}
                onBlur={(event) => {
                  const label = event.target.value.trim();
                  const taken = options.some(
                    (known) => known.id !== option.id && known.label.toLowerCase() === label.toLowerCase(),
                  );
                  if (label && label !== option.label && !taken) update(option.id, { label });
                  else event.target.value = option.label;
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
              <span className="document-option-use">{plural("work.document.option.use", use.get(option.id) ?? 0)}</span>
            </span>
            <button
              type="button"
              className="document-cell-icon"
              aria-label={t("work.document.option.delete", { option: option.label })}
              title={t("work.document.option.delete", { option: option.label })}
              onClick={() => save(options.filter((known) => known.id !== option.id))}
            >
              <TrashIcon size={16} />
            </button>
          </li>
        ))}
      </ul>
      {options.length < maxColumnOptions ? <NewOption onAdd={add} /> : null}
      {colored ? <ColorMenu option={colored} onPick={(color) => update(colored.id, { color })} /> : null}
    </>
  );
}

function PersonPicker({
  editor,
  target,
  table,
  itemId,
  onClose,
}: {
  editor: AnyEditor;
  target: CellTarget;
  table: DocumentTable;
  itemId: string | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState(target.query ?? "");
  const [people, setPeople] = useState<MentionCandidate[]>([]);
  const [active, setActive] = useState(0);
  const driveStatus = useDriveStatus();
  const selfId = driveStatus.data?.state === "ready" ? driveStatus.data.person.id : null;
  const cell = table.rows[target.row]?.cells[target.column];
  const chosen = cellPeople(cell ? documentCellContent(cell) : []);
  const chosenIds = new Set(chosen.map((person) => person.personId));
  const searching = query.trim() !== "";
  const chosenFirst: MentionCandidate[] = searching
    ? []
    : chosen.map((person) => ({ ...person, email: null, picture: null, reachable: null }));
  const listed = [...chosenFirst, ...people.filter((person) => searching || !chosenIds.has(person.personId))];
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      void mentionCandidates(query, itemId, selfId).then((found) => {
        if (live) setPeople(found);
      });
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query, itemId, selfId]);
  const clear = () => {
    changeTable(editor, target.blockId, (latest) => withCell(latest, target.row, target.column, []));
    onClose();
  };
  const toggle = (person: CellPerson) => {
    changeTable(editor, target.blockId, (latest) => {
      const latestCell = latest.rows[target.row]?.cells[target.column];
      return withCell(
        latest,
        target.row,
        target.column,
        toggledPerson(latestCell ? documentCellContent(latestCell) : [], person),
      );
    });
    setQuery("");
    setActive(0);
  };
  const rows: { key: string; pick: () => void; node: ReactNode; on: boolean }[] = [
    {
      key: "nobody",
      pick: clear,
      on: chosen.length === 0,
      node: (
        <>
          <UserMinusIcon size={16} />
          <span className="document-cell-space">{t("work.document.person.nobody")}</span>
        </>
      ),
    },
    ...listed.map((person) => ({
      key: person.personId,
      pick: () => toggle({ personId: person.personId, name: person.name }),
      on: chosenIds.has(person.personId),
      node: (
        <>
          <PersonAvatar seed={person.personId} name={person.name} picture={person.picture} className="av s" />
          <span className="document-cell-space">{person.name}</span>
        </>
      ),
    })),
  ];
  return (
    <>
      <label className="document-person-search">
        <SearchIcon size={16} />
        <input
          autoFocus
          value={query}
          placeholder={t("work.document.person.search")}
          aria-label={t("work.document.person.search")}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") setActive((index) => Math.min(rows.length - 1, index + 1));
            else if (event.key === "ArrowUp") setActive((index) => Math.max(0, index - 1));
            else if (event.key === "Enter" && rows[active]) rows[active].pick();
            else return;
            event.preventDefault();
          }}
        />
      </label>
      <div
        className="document-cell-list"
        role="listbox"
        aria-multiselectable="true"
        aria-label={t("work.document.mention.list")}
      >
        {rows.map((row, index) => (
          <div
            key={row.key}
            role="option"
            aria-selected={row.on}
            className={`document-cell-row${index === active ? " on" : ""}`}
            onMouseEnter={() => setActive(index)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={row.pick}
          >
            {row.node}
            {row.on ? <CheckIcon size={16} className="document-cell-check" /> : null}
          </div>
        ))}
        {query && people.length === 0 ? (
          <div className="document-cell-empty">{t("work.document.mention.none")}</div>
        ) : null}
      </div>
    </>
  );
}

function DatePicker({
  editor,
  target,
  table,
  onClose,
}: {
  editor: AnyEditor;
  target: CellTarget;
  table: DocumentTable;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const cell = table.rows[target.row]?.cells[target.column];
  const current = cell ? (cellDate(documentCellContent(cell)) ?? "") : "";
  const write = (content: DocumentInline[]) => {
    changeTable(editor, target.blockId, (latest) => withCell(latest, target.row, target.column, content));
    onClose();
  };
  return (
    <>
      <label className="document-cell-label" htmlFor="document-date-input">
        {columnName(table, target.column)}
      </label>
      <input
        id="document-date-input"
        className="document-cell-field"
        type="date"
        autoFocus
        defaultValue={current}
        onChange={(event) => {
          const date = parseCellDate(event.target.value);
          if (date) write(dateCell(date));
        }}
      />
      {current ? (
        <button type="button" className="document-cell-row" onClick={() => write([])}>
          <TrashIcon size={16} />
          {t("work.document.date.clear")}
        </button>
      ) : null}
    </>
  );
}

function LinkEditor({
  editor,
  target,
  table,
  onClose,
}: {
  editor: AnyEditor;
  target: CellTarget;
  table: DocumentTable;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const cell = table.rows[target.row]?.cells[target.column];
  const link = cell ? documentCellContent(cell).find((inline) => inline.type === "link") : undefined;
  const [href, setHref] = useState(link?.type === "link" ? link.href : "");
  const [title, setTitle] = useState(link?.type === "link" ? link.content.map((part) => part.text).join("") : "");
  const safe = isSafeDocumentLink(href.trim());
  const write = (content: DocumentInline[]) => {
    changeTable(editor, target.blockId, (latest) => withCell(latest, target.row, target.column, content));
    onClose();
  };
  return (
    <form
      className="document-link-editor"
      onSubmit={(event) => {
        event.preventDefault();
        const url = href.trim();
        if (!safe) return;
        write([{ type: "link", href: url, content: [{ type: "text", text: title.trim() || url, styles: {} }] }]);
      }}
    >
      <label className="document-cell-label" htmlFor="document-link-url">
        {t("work.document.link.url")}
      </label>
      <input
        id="document-link-url"
        className="document-cell-field"
        type="url"
        autoFocus
        value={href}
        placeholder="https://"
        aria-invalid={href.trim() !== "" && !safe}
        onChange={(event) => setHref(event.target.value)}
      />
      <label className="document-cell-label" htmlFor="document-link-title">
        {t("work.document.link.title")}
      </label>
      <input
        id="document-link-title"
        className="document-cell-field"
        value={title}
        maxLength={200}
        onChange={(event) => setTitle(event.target.value)}
      />
      <div className="document-link-actions">
        {link ? (
          <button type="button" className="document-cell-row" onClick={() => write([])}>
            <TrashIcon size={16} />
            {t("work.document.link.remove")}
          </button>
        ) : null}
        <button type="submit" className="btn p sm" disabled={!safe}>
          {t("work.document.link.save")}
        </button>
      </div>
    </form>
  );
}

type ImagePickProblem = EditableImageProblem | "failed";

const imagePickProblems = {
  type: "work.editable.images.wrongType",
  size: "work.editable.images.tooLarge",
  failed: "work.editable.images.failed",
} as const;

function imageFileIn(data: DataTransfer | null): File | null {
  return Array.from(data?.files ?? []).find((file) => file.type.startsWith("image/")) ?? null;
}

function ImagePicker({
  editor,
  target,
  table,
  onView,
  onClose,
}: {
  editor: AnyEditor;
  target: CellTarget;
  table: DocumentTable;
  onView: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [browsing, setBrowsing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<ImagePickProblem | null>(null);
  const [over, setOver] = useState(false);
  const cell = table.rows[target.row]?.cells[target.column];
  const current = cell ? cellImage(documentCellContent(cell)) : null;
  const write = useCallback(
    (content: DocumentInline[]) => {
      changeTable(editor, target.blockId, (latest) => withCell(latest, target.row, target.column, content));
      onClose();
    },
    [editor, onClose, target.blockId, target.column, target.row],
  );
  const upload = useCallback(
    async (file: File) => {
      setUploading(true);
      setProblem(null);
      try {
        const stored = await uploadEditableImage(file);
        void client.invalidateQueries({ queryKey: editableImagesKey });
        write(imageCell(stored.fileId, stored.name));
      } catch (error) {
        setProblem(error instanceof EditableImageError ? error.problem : "failed");
        setUploading(false);
      }
    },
    [client, write],
  );
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const file = imageFileIn(event.clipboardData);
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      void upload(file);
    };
    window.addEventListener("paste", paste, true);
    return () => window.removeEventListener("paste", paste, true);
  }, [upload]);
  return (
    <>
      <div
        className={`document-image-drop${over ? " over" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const file = imageFileIn(event.dataTransfer);
          if (file) void upload(file);
        }}
      >
        <PictureIcon size={20} />
        {uploading ? (
          <span>{t("work.document.cellImage.uploading")}</span>
        ) : (
          <span>
            <b>{t("work.document.cellImage.paste")}</b> {t("work.document.cellImage.drop")}
          </span>
        )}
      </div>
      {problem ? (
        <div className="document-image-problem-line" role="alert">
          <WarningCircleIcon size={15} />
          {t(imagePickProblems[problem])}
        </div>
      ) : null}
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
      <button type="button" className="document-cell-row" disabled={uploading} onClick={() => input.current?.click()}>
        <UploadSimpleIcon size={16} />
        {t("work.document.cellImage.upload")}
      </button>
      <button
        type="button"
        className="document-cell-row"
        aria-expanded={browsing}
        disabled={uploading}
        onClick={() => setBrowsing((open) => !open)}
      >
        <FolderIcon size={16} />
        {t("work.document.cellImage.fromFiles")}
      </button>
      {browsing ? (
        <div className="document-image-files">
          <ImageFromFiles onPick={({ fileId, name }) => write(imageCell(fileId, name))} />
        </div>
      ) : null}
      {current ? (
        <>
          <div className="document-cell-sep" />
          <button type="button" className="document-cell-row" onClick={onView}>
            <EyeIcon size={16} />
            {t("work.document.cellImage.view")}
          </button>
          <button type="button" className="document-cell-row" onClick={() => write([])}>
            <TrashIcon size={16} />
            {t("work.document.cellImage.remove")}
          </button>
        </>
      ) : null}
    </>
  );
}

type RowImage = { row: number; fileId: string; name: string };

function tableImages(table: DocumentTable, column: number): RowImage[] {
  const images: RowImage[] = [];
  for (let row = table.headerRows ?? 0; row < table.rows.length; row += 1) {
    const cell = table.rows[row]?.cells[column];
    const image = cell ? cellImage(documentCellContent(cell)) : null;
    if (image) images.push({ row, ...image });
  }
  return images;
}

function rowTitle(table: DocumentTable, row: number, column: number): string {
  const cells = table.rows[row]?.cells ?? [];
  for (let index = 0; index < cells.length; index += 1) {
    const cell = cells[index];
    if (index === column || !cell || columnTypeOf(table, index) !== "text") continue;
    const text = documentInlineText(documentCellContent(cell)).trim();
    if (text) return text;
  }
  return columnName(table, column);
}

const minZoom = 0.1;
const maxZoom = 4;
const zoomStep = 1.25;

function ImageViewer({
  table,
  target,
  readOnly,
  onReplace,
  onRemove,
  onClose,
}: {
  table: DocumentTable;
  target: CellTarget;
  readOnly: boolean;
  onReplace: (row: number) => void;
  onRemove: (row: number) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const imageSource = useEditableImageSource();
  const images = useMemo(() => tableImages(table, target.column), [table, target.column]);
  const [row, setRow] = useState(target.row);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const found = images.findIndex((image) => image.row === row);
  const index =
    found >= 0
      ? found
      : Math.min(
          images.length - 1,
          Math.max(
            0,
            images.findIndex((image) => image.row > row),
          ),
        );
  const image = images[index];
  const fit = natural ? Math.min(1, stageSize.width / natural.width, stageSize.height / natural.height) || 1 : 1;
  const scale = zoom ?? fit;
  const go = useCallback(
    (step: number) => {
      const next = images[(index + step + images.length) % images.length];
      if (!next) return;
      setRow(next.row);
      setNatural(null);
      setZoom(null);
    },
    [images, index],
  );
  const zoomBy = useCallback(
    (factor: number) => setZoom(Math.min(maxZoom, Math.max(minZoom, scale * factor))),
    [scale],
  );
  useEffect(() => {
    if (images.length === 0) onClose();
  }, [images.length, onClose]);
  useEffect(() => closeButton.current?.focus(), []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowLeft") go(-1);
      else if (event.key === "ArrowRight") go(1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [go, onClose]);
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setStageSize({ width: element.clientWidth - 48, height: element.clientHeight - 48 });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomBy(event.deltaY < 0 ? zoomStep : 1 / zoomStep);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [zoomBy]);
  if (!image) return null;
  const zoomed =
    natural !== null && (natural.width * scale > stageSize.width || natural.height * scale > stageSize.height);
  return createPortal(
    <div
      className="document-image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={t("work.document.cellImage.viewer")}
    >
      <div className="document-image-viewer-top">
        <span className="document-image-viewer-title">{rowTitle(table, image.row, target.column)}</span>
        <span className="document-image-viewer-name">{image.name}</span>
        <span className="document-image-viewer-space" />
        {readOnly ? null : (
          <>
            <button type="button" className="document-image-viewer-button" onClick={() => onReplace(image.row)}>
              <ArrowsClockwiseIcon size={15} weight="bold" />
              {t("work.document.cellImage.replace")}
            </button>
            <button type="button" className="document-image-viewer-button" onClick={() => onRemove(image.row)}>
              <TrashIcon size={15} weight="bold" />
              {t("work.document.cellImage.remove")}
            </button>
          </>
        )}
        <button
          ref={closeButton}
          type="button"
          className="document-image-viewer-button round"
          aria-label={t("work.document.cellImage.close")}
          title={t("work.document.cellImage.close")}
          onClick={onClose}
        >
          <XIcon size={15} weight="bold" />
        </button>
      </div>
      <div className="document-image-viewer-middle">
        {images.length > 1 ? (
          <button
            type="button"
            className="document-image-viewer-button round nav"
            aria-label={t("work.document.cellImage.previous")}
            title={t("work.document.cellImage.previous")}
            onClick={() => go(-1)}
          >
            <CaretLeftIcon size={16} weight="bold" />
          </button>
        ) : null}
        <div
          ref={stage}
          className={`document-image-viewer-stage${zoomed ? " zoomed" : ""}`}
          onPointerDown={(event) => {
            if (!zoomed) return;
            drag.current = { x: event.clientX, y: event.clientY };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start) return;
            event.currentTarget.scrollBy(start.x - event.clientX, start.y - event.clientY);
            drag.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
        >
          <img
            key={image.fileId}
            src={imageSource(image.fileId)}
            alt={image.name}
            draggable={false}
            style={
              natural ? { width: natural.width * scale, height: natural.height * scale } : { visibility: "hidden" }
            }
            onLoad={(event) =>
              setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
            }
          />
        </div>
        {images.length > 1 ? (
          <button
            type="button"
            className="document-image-viewer-button round nav"
            aria-label={t("work.document.cellImage.next")}
            title={t("work.document.cellImage.next")}
            onClick={() => go(1)}
          >
            <CaretRightIcon size={16} weight="bold" />
          </button>
        ) : null}
      </div>
      <div className="document-image-viewer-foot">
        <span className="document-image-viewer-zoom">
          <button
            type="button"
            aria-label={t("work.document.cellImage.zoomOut")}
            title={t("work.document.cellImage.zoomOut")}
            disabled={scale <= minZoom}
            onClick={() => zoomBy(1 / zoomStep)}
          >
            <MinusIcon size={15} weight="bold" />
          </button>
          <span className="document-image-viewer-percent">{Math.round(scale * 100)}%</span>
          <button
            type="button"
            aria-label={t("work.document.cellImage.zoomIn")}
            title={t("work.document.cellImage.zoomIn")}
            disabled={scale >= maxZoom}
            onClick={() => zoomBy(zoomStep)}
          >
            <PlusIcon size={15} weight="bold" />
          </button>
          <button type="button" className="fit" onClick={() => setZoom(null)}>
            <ArrowsInSimpleIcon size={15} weight="bold" />
            {t("work.document.cellImage.fit")}
          </button>
        </span>
        <span>{t("work.document.cellImage.position", { index: index + 1, total: images.length })}</span>
      </div>
    </div>,
    document.body,
  );
}

function cellAnchor(anchor: HTMLElement, row: number, column: number): HTMLElement {
  const table = anchor.closest("table");
  return table?.rows[row]?.cells[column] ?? anchor;
}

export function TypedCellPopover({
  editor,
  target: opened,
  itemId,
  readOnly = false,
  onClose,
}: {
  editor: AnyEditor;
  target: CellTarget;
  itemId: string | null;
  readOnly?: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [target, setTarget] = useState(opened);
  const [editing, setEditing] = useState(target.edit);
  const [viewing, setViewing] = useState(target.view === true);
  const [table, setTable] = useState(() => {
    const block = tableBlock(editor, target.blockId);
    return block ? tableOf(editor, block) : null;
  });
  useEffect(
    () =>
      editor.onChange(() => {
        const block = tableBlock(editor, target.blockId);
        if (!block) onClose();
        else setTable(tableOf(editor, block));
      }),
    [editor, target.blockId, onClose],
  );
  if (!table) return null;
  const type = columnTypeOf(table, target.column);
  if (type === "image" && (viewing || readOnly)) {
    return (
      <ImageViewer
        table={table}
        target={target}
        readOnly={readOnly}
        onClose={onClose}
        onReplace={(row) => {
          setTarget({ ...target, row, anchor: cellAnchor(target.anchor, row, target.column), view: false });
          setViewing(false);
        }}
        onRemove={(row) => changeTable(editor, target.blockId, (latest) => withCell(latest, row, target.column, []))}
      />
    );
  }
  const label =
    type === "person"
      ? t("work.document.person.search")
      : type === "image"
        ? t("work.document.cellImage.menu", { column: columnName(table, target.column) })
        : type === "date" || type === "link"
          ? columnName(table, target.column)
          : t("work.document.option.list", { column: columnName(table, target.column) });
  return (
    <Popover
      anchor={target.anchor}
      className={
        editing
          ? "document-option-editor"
          : type === "person"
            ? "document-person-picker"
            : type === "image"
              ? "document-image-picker"
              : "document-option-picker"
      }
      label={label}
      onClose={onClose}
    >
      {type === "person" ? (
        <PersonPicker editor={editor} target={target} table={table} itemId={itemId} onClose={onClose} />
      ) : type === "image" ? (
        <ImagePicker editor={editor} target={target} table={table} onView={() => setViewing(true)} onClose={onClose} />
      ) : type === "date" ? (
        <DatePicker editor={editor} target={target} table={table} onClose={onClose} />
      ) : type === "link" ? (
        <LinkEditor editor={editor} target={target} table={table} onClose={onClose} />
      ) : editing || target.row < (table.headerRows ?? 0) ? (
        <OptionEditor editor={editor} target={target} table={table} />
      ) : (
        <OptionPicker editor={editor} target={target} table={table} onEdit={() => setEditing(true)} onClose={onClose} />
      )}
    </Popover>
  );
}

type ColumnFooter = {
  key: string;
  kind: "count" | "sum";
  checked: number;
  total: number;
  sum: number;
  top: number;
  left: number;
  width: number;
};

export function ColumnTypeIcons({
  editor,
  host,
  shownRows,
}: {
  editor: AnyEditor;
  host: RefObject<HTMLElement | null>;
  shownRows: ReadonlyMap<string, readonly number[]>;
}) {
  const { t, locale } = useI18n();
  const [marks, setMarks] = useState<{ key: string; type: DocumentColumnType; top: number; left: number }[]>([]);
  const [footers, setFooters] = useState<ColumnFooter[]>([]);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const root = host.current;
        if (!root) return;
        const origin = root.getBoundingClientRect();
        const next: typeof marks = [];
        const sums: ColumnFooter[] = [];
        walkTables(editor.document, (block) => {
          const whole = tableOf(editor, block);
          if (!whole.headerRows || !hasTypedColumns(whole)) return;
          const shown = shownRows.get(block.id);
          const table = shown ? withRows(whole, shown) : whole;
          const element = root.querySelector<HTMLTableElement>(`[data-id="${CSS.escape(block.id)}"] table`);
          const header = element?.rows[0];
          if (!header) return;
          const bottom = element.getBoundingClientRect().bottom - origin.top;
          const clip = (element.closest(".tableWrapper") ?? element).getBoundingClientRect();
          Array.from(header.cells).forEach((cell, column) => {
            const type = columnTypeOf(table, column);
            if (type === "text") return;
            const rect = cell.getBoundingClientRect();
            if (rect.right > clip.right + 1 || rect.left + rect.width / 2 < clip.left) return;
            const place = { top: bottom, left: rect.left - origin.left, width: rect.width };
            if (shown?.length === 0) {
              next.push({
                key: `${block.id}:${column}`,
                type,
                top: rect.top - origin.top + rect.height / 2,
                left: rect.right - origin.left,
              });
              return;
            }
            if (type === "checkbox") {
              sums.push({
                key: `${block.id}:${column}`,
                kind: "count",
                sum: 0,
                ...columnCheckCount(table, column),
                ...place,
              });
            }
            const sum = type === "number" ? columnSum(table, column) : null;
            if (sum !== null)
              sums.push({ key: `${block.id}:${column}`, kind: "sum", checked: 0, total: 0, sum, ...place });
            next.push({
              key: `${block.id}:${column}`,
              type,
              top: rect.top - origin.top + rect.height / 2,
              left: rect.right - origin.left,
            });
          });
        });
        setMarks(next);
        setFooters(sums);
      });
    };
    measure();
    const stop = editor.onChange(measure);
    const observer = new ResizeObserver(measure);
    if (host.current) observer.observe(host.current);
    const page = host.current?.querySelector(".bn-editor");
    if (page) observer.observe(page);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      cancelAnimationFrame(frame);
      stop();
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [editor, host, shownRows]);
  return (
    <>
      {marks.map((mark) => {
        const TypeIcon = typeIcons[mark.type];
        return (
          <span
            key={mark.key}
            className="document-column-icon"
            style={{ top: mark.top, left: mark.left }}
            aria-hidden="true"
          >
            <TypeIcon size={14} />
          </span>
        );
      })}
      {footers.map((footer) => (
        <span
          key={footer.key}
          className={`document-column-footer ${footer.kind}`}
          style={{ top: footer.top, left: footer.left, width: footer.width }}
        >
          {footer.kind === "count" ? (
            t("work.document.footer.count", { checked: footer.checked, total: footer.total })
          ) : (
            <>
              {t("work.document.footer.sum")} <b>{new Intl.NumberFormat(locale).format(footer.sum)}</b>
            </>
          )}
        </span>
      ))}
    </>
  );
}
