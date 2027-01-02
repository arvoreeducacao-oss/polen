import { CaretDownIcon, CaretRightIcon, CheckIcon, FunnelSimpleIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { EyeIcon, RowsIcon } from "../../../../components/icons.tsx";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  columnName,
  columnOptions,
  columnTypeOf,
  documentCellContent,
  hasTypedColumns,
  tableWidth,
  type DocumentTable,
} from "@polen/shared";
import { useI18n } from "../../../../lib/i18n.tsx";
import { useDriveStatus } from "../../../drive/api.ts";
import type { HiddenRows } from "./find-text.ts";
import { tableColumnsOf } from "./table-column-cells.ts";
import { formatCellDate } from "./table-columns.tsx";
import {
  groupedLayout,
  groupedTableStyle,
  groupHeaderSpace,
  groupHeaderTops,
  type GroupedLayout,
} from "./table-groups.ts";
import {
  defaultCondition,
  documentViewKey,
  emptyTableView,
  groupableColumns,
  groupByColumn,
  isFiltering,
  liveConditions,
  liveGroupBy,
  operatorNeedsValue,
  operatorsFor,
  parseDocumentView,
  rowGroups,
  rowsShown,
  storedDocumentView,
  toggledGroup,
  type DocumentView,
  type FilterCondition,
  type FilterOperator,
  type RowGroup,
  type TableRowsShown,
  type TableView,
} from "./table-view.ts";

type EditorTableBlock = { id: string; type: string; props: Record<string, unknown>; content: unknown };
type ViewEditor = {
  readonly document: unknown[];
  readonly prosemirrorState: { readonly doc: ProseMirrorNode };
  onChange(callback: () => void): () => void;
};

export const tableBarSpace = 44;
const minimumBarWidth = 360;

const operatorLabels: Record<FilterOperator, `work.document.view.operator.${FilterOperator}`> = {
  is: "work.document.view.operator.is",
  isNot: "work.document.view.operator.isNot",
  contains: "work.document.view.operator.contains",
  notContains: "work.document.view.operator.notContains",
  before: "work.document.view.operator.before",
  after: "work.document.view.operator.after",
  greater: "work.document.view.operator.greater",
  less: "work.document.view.operator.less",
  empty: "work.document.view.operator.empty",
  notEmpty: "work.document.view.operator.notEmpty",
};

function viewTables(
  blocks: unknown[],
  columnsByBlock: ReadonlyMap<string, DocumentTable["columns"]>,
  into: { id: string; table: DocumentTable }[] = [],
) {
  for (const block of blocks as (EditorTableBlock & { children?: unknown[] })[]) {
    if (block.type === "table") {
      const table = { ...(block.content as DocumentTable), columns: columnsByBlock.get(block.id) };
      if (table.headerRows && hasTypedColumns(table)) into.push({ id: block.id, table });
    }
    if (block.children?.length) viewTables(block.children, columnsByBlock, into);
  }
  return into;
}

function useStoredView(artifactId: string, personId: string | null) {
  const key = documentViewKey(personId, artifactId);
  const [view, setView] = useState<DocumentView>(() => readView(key));
  const loaded = useRef(key);
  useEffect(() => {
    if (loaded.current === key) return;
    loaded.current = key;
    setView(readView(key));
  }, [key]);
  const change = useCallback(
    (tableId: string, next: TableView) => {
      setView((current) => {
        const updated = { ...current, [tableId]: next };
        try {
          const raw = storedDocumentView(updated);
          if (raw) window.localStorage.setItem(key, raw);
          else window.localStorage.removeItem(key);
        } catch {
          return updated;
        }
        return updated;
      });
    },
    [key],
  );
  return [view, change] as const;
}

function readView(key: string): DocumentView {
  try {
    return parseDocumentView(window.localStorage.getItem(key));
  } catch {
    return {};
  }
}

function peopleIn(table: DocumentTable, column: number): { id: string; name: string }[] {
  const people = new Map<string, string>();
  table.rows.forEach((row, index) => {
    if (index < (table.headerRows ?? 0)) return;
    const cell = row.cells[column];
    for (const inline of cell ? documentCellContent(cell) : []) {
      if (inline.type === "mention") people.set(inline.props.personId, inline.props.name);
    }
  });
  return [...people].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

function useConditionText() {
  const { t, locale } = useI18n();
  return useCallback(
    (table: DocumentTable, condition: FilterCondition): string | null => {
      const type = columnTypeOf(table, condition.column);
      const column = columnName(table, condition.column);
      if (!operatorNeedsValue(condition.operator)) {
        return t("work.document.view.chip.noValue", { column, rule: t(operatorLabels[condition.operator]) });
      }
      if (!condition.value) return null;
      const value =
        type === "option"
          ? columnOptions(table, condition.column).find((option) => option.id === condition.value)?.label
          : type === "person"
            ? peopleIn(table, condition.column).find((person) => person.id === condition.value)?.name
            : type === "checkbox"
              ? t(condition.value === "yes" ? "work.document.view.yes" : "work.document.view.no")
              : type === "date"
                ? formatCellDate(condition.value, locale)
                : condition.value;
      if (!value) return null;
      return condition.operator === "is"
        ? t("work.document.view.chip.is", { column, value })
        : t("work.document.view.chip.rule", { column, rule: t(operatorLabels[condition.operator]), value });
    },
    [locale, t],
  );
}

function ValueField({
  table,
  condition,
  onChange,
}: {
  table: DocumentTable;
  condition: FilterCondition;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const type = columnTypeOf(table, condition.column);
  const label = t("work.document.view.value");
  if (!operatorNeedsValue(condition.operator)) return <span className="document-view-value-none" />;
  if (type === "option" || type === "person" || type === "checkbox") {
    const choices =
      type === "option"
        ? columnOptions(table, condition.column).map((option) => ({ id: option.id, label: option.label }))
        : type === "person"
          ? peopleIn(table, condition.column).map((person) => ({ id: person.id, label: person.name }))
          : [
              { id: "yes", label: t("work.document.view.yes") },
              { id: "no", label: t("work.document.view.no") },
            ];
    return (
      <select
        className="document-view-select grow"
        aria-label={label}
        value={condition.value}
        onChange={(event) => onChange(event.target.value)}
      >
        {type === "checkbox" ? null : <option value="">{t("work.document.view.choose")}</option>}
        {choices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      className="document-view-select grow"
      aria-label={label}
      type={type === "date" ? "date" : type === "number" || type === "id" ? "number" : "text"}
      value={condition.value}
      maxLength={500}
      placeholder={type === "text" || type === "link" ? t("work.document.view.typeHere") : undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function useAnchoredPanel(anchor: HTMLElement, onClose: () => void, fallbackWidth: number) {
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ top: 0, left: 0 });
  useLayoutEffect(() => {
    const update = () => {
      const rect = anchor.getBoundingClientRect();
      const width = panel.current?.offsetWidth ?? fallbackWidth;
      setPlace({ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, fallbackWidth]);
  useEffect(() => {
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || anchor.contains(target)) return;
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
  return { panel, place };
}

function FilterMenu({
  anchor,
  table,
  view,
  onChange,
  onClose,
}: {
  anchor: HTMLElement;
  table: DocumentTable;
  view: TableView;
  onChange: (view: TableView) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { panel, place } = useAnchoredPanel(anchor, onClose, 480);
  const conditions = liveConditions(table, view);
  const replace = (index: number, condition: FilterCondition | null) =>
    onChange({
      ...view,
      conditions: conditions.flatMap((known, at) => (at !== index ? [known] : condition ? [condition] : [])),
    });
  const columns = Array.from({ length: tableWidth(table) }, (_, index) => index);
  const unused = columns.find((column) => !conditions.some((condition) => condition.column === column)) ?? 0;
  return createPortal(
    <div
      ref={panel}
      className="document-cell-popover document-view-menu"
      role="dialog"
      aria-label={t("work.document.view.menuTitle")}
      style={{ top: place.top, left: place.left }}
    >
      <div className="document-cell-label">{t("work.document.view.menuTitle")}</div>
      {conditions.map((condition, index) => (
        <div className="document-view-condition" key={`${index}:${condition.column}`}>
          <select
            className="document-view-select"
            aria-label={t("work.document.view.column")}
            value={condition.column}
            onChange={(event) => replace(index, defaultCondition(table, Number(event.target.value)))}
          >
            {columns.map((column) => (
              <option key={column} value={column}>
                {columnName(table, column)}
              </option>
            ))}
          </select>
          <select
            className="document-view-select"
            aria-label={t("work.document.view.rule")}
            value={condition.operator}
            onChange={(event) => replace(index, { ...condition, operator: event.target.value as FilterOperator })}
          >
            {operatorsFor(columnTypeOf(table, condition.column)).map((operator) => (
              <option key={operator} value={operator}>
                {t(operatorLabels[operator])}
              </option>
            ))}
          </select>
          <ValueField
            table={table}
            condition={condition}
            onChange={(value) => replace(index, { ...condition, value })}
          />
          <button
            type="button"
            className="document-cell-icon"
            aria-label={t("work.document.view.removeCondition")}
            title={t("work.document.view.removeCondition")}
            onClick={() => replace(index, null)}
          >
            <XIcon size={15} />
          </button>
        </div>
      ))}
      {conditions.length < 20 ? (
        <button
          type="button"
          className="document-cell-row document-view-add"
          onClick={() => onChange({ ...view, conditions: [...conditions, defaultCondition(table, unused)] })}
        >
          <PlusIcon size={15} />
          {t("work.document.view.addCondition")}
        </button>
      ) : null}
      <div className="document-cell-sep" />
      <div className="document-view-only-you">
        <EyeIcon size={15} />
        {t("work.document.view.onlyYou")}
      </div>
    </div>,
    document.body,
  );
}

function GroupMenu({
  anchor,
  table,
  view,
  onChange,
  onClose,
}: {
  anchor: HTMLElement;
  table: DocumentTable;
  view: TableView;
  onChange: (view: TableView) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { panel, place } = useAnchoredPanel(anchor, onClose, 240);
  const current = liveGroupBy(table, view);
  return createPortal(
    <div
      ref={panel}
      className="document-cell-popover document-view-group-menu"
      role="dialog"
      aria-label={t("work.document.view.groupMenuTitle")}
      style={{ top: place.top, left: place.left }}
    >
      <div className="document-cell-label">{t("work.document.view.groupMenuTitle")}</div>
      {groupableColumns(table).map((column) => {
        const on = current?.column === column;
        return (
          <button
            key={column}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            className={`document-cell-row${on ? " on" : ""}`}
            onClick={() => {
              onChange({ ...view, groupBy: groupByColumn(table, column), collapsed: on ? view.collapsed : [] });
              onClose();
            }}
          >
            <RowsIcon size={15} />
            <span className="document-view-group-name">{columnName(table, column)}</span>
            {on ? <CheckIcon size={15} /> : null}
          </button>
        );
      })}
      {current ? (
        <>
          <div className="document-cell-sep" />
          <button
            type="button"
            className="document-cell-row"
            onClick={() => {
              onChange({ ...view, groupBy: null, collapsed: [] });
              onClose();
            }}
          >
            <XIcon size={15} />
            {t("work.document.view.ungroup")}
          </button>
        </>
      ) : null}
      <div className="document-cell-sep" />
      <div className="document-view-only-you">
        <EyeIcon size={15} />
        {t("work.document.view.onlyYou")}
      </div>
    </div>,
    document.body,
  );
}

type GroupPlace = { key: string; top: number };
type BarPlace = { id: string; top: number; left: number; width: number; emptyTop: number; groups: GroupPlace[] };

function GroupHeaders({
  place,
  table,
  groups,
  view,
  onChange,
}: {
  place: BarPlace;
  table: DocumentTable;
  groups: readonly RowGroup[];
  view: TableView;
  onChange: (view: TableView) => void;
}) {
  const { t } = useI18n();
  const groupBy = liveGroupBy(table, view);
  if (!groupBy) return null;
  return (
    <>
      {place.groups.map(({ key, top }) => {
        const group = groups.find((known) => known.key === key);
        if (!group) return null;
        const name = group.option?.label ?? t("work.document.view.groupNone", { column: groupBy.columnName });
        const open = !group.collapsed;
        return (
          <div
            key={key}
            className={`document-view-group${open ? "" : " closed"}`}
            style={{ top, left: place.left, width: place.width, height: groupHeaderSpace }}
          >
            <button
              type="button"
              className="document-view-group-toggle"
              aria-expanded={open}
              aria-label={t(open ? "work.document.view.collapseGroup" : "work.document.view.expandGroup", {
                group: name,
              })}
              onClick={() => onChange(toggledGroup(view, key))}
            >
              {open ? <CaretDownIcon size={13} /> : <CaretRightIcon size={13} />}
              {group.option ? (
                <span className={`document-option opt-${group.option.color}`}>{name}</span>
              ) : (
                <span className="document-view-group-none">{name}</span>
              )}
              <span className="document-view-group-count">{group.shown.length}</span>
            </button>
          </div>
        );
      })}
    </>
  );
}

function useScrollEdges() {
  const row = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ before: false, after: false });
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const update = () => {
      const before = element.scrollLeft > 1;
      const after = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      setEdges((current) => (current.before === before && current.after === after ? current : { before, after }));
    };
    update();
    element.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    for (const child of Array.from(element.children)) observer.observe(child);
    return () => {
      element.removeEventListener("scroll", update);
      observer.disconnect();
    };
  });
  return { row, edges };
}

function TableBar({
  place,
  table,
  view,
  rows,
  me,
  onChange,
}: {
  place: BarPlace;
  table: DocumentTable;
  view: TableView;
  rows: TableRowsShown;
  me: string | null;
  onChange: (view: TableView) => void;
}) {
  const { t, plural } = useI18n();
  const conditionText = useConditionText();
  const filterButton = useRef<HTMLButtonElement>(null);
  const groupButton = useRef<HTMLSpanElement>(null);
  const tools = useScrollEdges();
  const [menuOpen, setMenuOpen] = useState(false);
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const closeGroupMenu = useCallback(() => setGroupMenuOpen(false), []);
  const groupBy = liveGroupBy(table, view);
  const canGroup = groupableColumns(table).length > 0;
  const withoutFilter: TableView = { ...view, conditions: [], onlyMine: false };
  const conditions = liveConditions(table, view);
  const filtering = isFiltering({ ...view, conditions });
  const singleOption =
    conditions.length === 1 &&
    conditions[0]?.operator === "is" &&
    columnTypeOf(table, conditions[0].column) === "option"
      ? columnOptions(table, conditions[0].column).find((option) => option.id === conditions[0]?.value)?.label
      : undefined;
  const emptyTitle = singleOption
    ? t(view.onlyMine ? "work.document.view.emptyMineOption" : "work.document.view.emptyOption", {
        option: singleOption,
      })
    : t(view.onlyMine ? "work.document.view.emptyMine" : "work.document.view.empty");
  return (
    <>
      <div
        className="document-view-bar"
        style={{ top: place.top, left: place.left, width: place.width }}
        role="toolbar"
        aria-label={t("work.document.view.bar")}
      >
        <div
          ref={tools.row}
          className="document-view-tools"
          data-more-before={tools.edges.before || undefined}
          data-more-after={tools.edges.after || undefined}
        >
          <button
            ref={filterButton}
            type="button"
            className={`document-view-button${menuOpen || conditions.length > 0 ? " on" : ""}`}
            aria-expanded={menuOpen}
            onClick={() => {
              if (!menuOpen && conditions.length === 0) {
                onChange({ ...view, conditions: [defaultCondition(table, 0)] });
              }
              setMenuOpen((open) => !open);
            }}
          >
            <FunnelSimpleIcon size={15} />
            {t("work.document.view.filter")}
          </button>
          {conditions.map((condition, index) => {
            const text = conditionText(table, condition);
            if (!text) return null;
            return (
              <span className="document-view-chip" key={`${index}:${condition.column}`}>
                <button type="button" className="document-view-chip-text" onClick={() => setMenuOpen(true)}>
                  {text}
                </button>
                <button
                  type="button"
                  className="document-view-chip-remove"
                  aria-label={t("work.document.view.removeNamed", { condition: text })}
                  title={t("work.document.view.removeCondition")}
                  onClick={() => onChange({ ...view, conditions: conditions.filter((_, at) => at !== index) })}
                >
                  <XIcon size={13} />
                </button>
              </span>
            );
          })}
          {canGroup ? (
            <span ref={groupButton} className="document-view-group-anchor">
              {groupBy ? (
                <span className="document-view-chip">
                  <button
                    type="button"
                    className="document-view-chip-text"
                    aria-expanded={groupMenuOpen}
                    onClick={() => setGroupMenuOpen((open) => !open)}
                  >
                    <RowsIcon size={14} />
                    {t("work.document.view.groupedBy", { column: groupBy.columnName })}
                  </button>
                  <button
                    type="button"
                    className="document-view-chip-remove"
                    aria-label={t("work.document.view.ungroup")}
                    title={t("work.document.view.ungroup")}
                    onClick={() => onChange({ ...view, groupBy: null, collapsed: [] })}
                  >
                    <XIcon size={13} />
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className={`document-view-button${groupMenuOpen ? " on" : ""}`}
                  aria-expanded={groupMenuOpen}
                  onClick={() => setGroupMenuOpen((open) => !open)}
                >
                  <RowsIcon size={15} />
                  {t("work.document.view.group")}
                </button>
              )}
            </span>
          ) : null}
          {me ? (
            <button
              type="button"
              role="switch"
              aria-checked={view.onlyMine}
              className={`document-view-switch${view.onlyMine ? " on" : ""}`}
              title={t("work.document.view.onlyMineHelp")}
              onClick={() => onChange({ ...view, conditions, onlyMine: !view.onlyMine })}
            >
              <span className="document-view-knob" aria-hidden="true" />
              {t("work.document.view.onlyMine")}
            </button>
          ) : null}
        </div>
        <span className="document-view-count" aria-live="polite">
          {filtering ? (
            <>
              <b>{rows.shown.length}</b> {plural("work.document.view.ofItems", rows.total)}
            </>
          ) : (
            plural("work.document.view.items", rows.total)
          )}
        </span>
        {filtering ? (
          <button type="button" className="document-view-clear" onClick={() => onChange(withoutFilter)}>
            {t("work.document.view.clear")}
          </button>
        ) : null}
      </div>
      {filtering && rows.shown.length === 0 && rows.total > 0 ? (
        <div
          className="document-view-empty"
          style={{ top: place.emptyTop, left: place.left, width: place.width }}
          role="status"
        >
          <b>{emptyTitle}</b>
          <span>{plural("work.document.view.hidden", rows.total)}</span>
          <button type="button" className="btn sm" onClick={() => onChange(withoutFilter)}>
            <XIcon size={14} />
            {t("work.document.view.clearFilter")}
          </button>
        </div>
      ) : null}
      {menuOpen && filterButton.current ? (
        <FilterMenu
          anchor={filterButton.current}
          table={table}
          view={{ ...view, conditions }}
          onChange={onChange}
          onClose={closeMenu}
        />
      ) : null}
      {groupMenuOpen && groupButton.current ? (
        <GroupMenu
          anchor={groupButton.current}
          table={table}
          view={view}
          onChange={onChange}
          onClose={closeGroupMenu}
        />
      ) : null}
    </>
  );
}

export type TableRowsById = ReadonlyMap<string, readonly number[]>;

const emptyHeight = 136;

type GroupPlan = { groups: RowGroup[]; layout: GroupedLayout };
type MeasuredWidths = { key: string; widths: number[] };

function structureKey(table: DocumentTable, pageWidth: number): string {
  return `${tableWidth(table)}:${JSON.stringify(table.columnWidths ?? [])}:${Math.round(pageWidth)}`;
}

export function TableViewBars({
  editor,
  host,
  artifactId,
  onRows,
  onHiddenRows,
}: {
  editor: ViewEditor;
  host: RefObject<HTMLElement | null>;
  artifactId: string;
  onRows: (rows: TableRowsById) => void;
  onHiddenRows: (rows: HiddenRows) => void;
}) {
  const status = useDriveStatus();
  const me = status.data?.state === "ready" ? status.data.person.id : null;
  const [view, changeView] = useStoredView(artifactId, me);
  const [tables, setTables] = useState(() => viewTables(editor.document, tableColumnsOf(editor.prosemirrorState.doc)));
  const [places, setPlaces] = useState<BarPlace[]>([]);
  const [widths, setWidths] = useState<ReadonlyMap<string, MeasuredWidths>>(() => new Map());
  useEffect(
    () => editor.onChange(() => setTables(viewTables(editor.document, tableColumnsOf(editor.prosemirrorState.doc)))),
    [editor],
  );
  const shownRows = useMemo(
    () => new Map(tables.map(({ id, table }) => [id, rowsShown(table, view[id] ?? emptyTableView, me)])),
    [tables, view, me],
  );
  useEffect(() => {
    onRows(new Map([...shownRows].map(([id, rows]) => [id, rows.shown])));
  }, [shownRows, onRows]);
  const plans = useMemo(() => {
    const next = new Map<string, GroupPlan>();
    for (const { id, table } of tables) {
      const tableView = view[id] ?? emptyTableView;
      const groupBy = liveGroupBy(table, tableView);
      const rows = shownRows.get(id);
      if (!groupBy || !rows || rows.shown.length === 0) continue;
      const groups = rowGroups(table, groupBy, rows.shown, tableView.collapsed);
      next.set(id, { groups, layout: groupedLayout(table.headerRows ?? 0, groups) });
    }
    return next;
  }, [tables, view, shownRows]);
  useEffect(() => {
    const hidden = new Map<string, ReadonlySet<number>>();
    for (const [id, rows] of shownRows) {
      const unseen = [...rows.hidden, ...(plans.get(id)?.layout.hidden ?? [])];
      if (unseen.length > 0) hidden.set(id, new Set(unseen));
    }
    onHiddenRows(hidden);
  }, [shownRows, plans, onHiddenRows]);
  const style = useMemo(
    () =>
      tables
        .map(({ id }) => {
          const block = `.bn-block[data-id="${CSS.escape(id)}"] > .bn-block-content > .tableWrapper`;
          const rows = shownRows.get(id);
          const hidden = (rows?.hidden ?? []).map(
            (row) => `${block} > .tableWrapper-inner > table > tbody > tr:nth-child(${row + 1})`,
          );
          const empty = rows && rows.shown.length === 0 && rows.total > 0;
          const plan = plans.get(id);
          const measured = widths.get(id);
          return [
            `${block}{margin-top:${tableBarSpace}px;${empty ? `margin-bottom:${emptyHeight}px;` : ""}}`,
            hidden.length ? `${hidden.join(",")}{display:none}` : "",
            plan && measured
              ? groupedTableStyle(`${block} > .tableWrapper-inner > table`, measured.widths, plan.layout)
              : "",
          ].join("");
        })
        .join(""),
    [tables, shownRows, plans, widths],
  );
  useLayoutEffect(() => {
    let frame = 0;
    const measureNow = () => {
      const root = host.current;
      if (!root) return;
      const origin = root.getBoundingClientRect();
      const pageWidth = root.querySelector<HTMLElement>(".bn-editor")?.clientWidth ?? 0;
      const next: BarPlace[] = [];
      const nextWidths = new Map(widths);
      let widthsChanged = false;
      for (const { id, table: content } of tables) {
        const wrapper = root.querySelector<HTMLElement>(
          `.bn-block[data-id="${CSS.escape(id)}"] > .bn-block-content > .tableWrapper`,
        );
        const element = wrapper?.querySelector("table");
        if (!wrapper || !element) continue;
        const plan = plans.get(id);
        const key = structureKey(content, pageWidth);
        const measured = widths.get(id);
        if (plan && !measured) {
          const header = element.rows[0];
          if (header) {
            nextWidths.set(id, {
              key,
              widths: Array.from(header.cells, (cell) => cell.getBoundingClientRect().width),
            });
            widthsChanged = true;
          }
        } else if (measured && measured.key !== key) {
          nextWidths.delete(id);
          widthsChanged = true;
        }
        const box = wrapper.getBoundingClientRect();
        const table = element.getBoundingClientRect();
        const left = Math.max(box.left, table.left);
        const right = Math.min(box.right, table.right);
        const headerRow = element.rows[(content.headerRows ?? 1) - 1];
        const groups =
          plan && measured && headerRow
            ? groupHeaderTops(headerRow.getBoundingClientRect().bottom - origin.top, plan.groups, (row) => {
                const line = element.rows[row];
                return line ? line.getBoundingClientRect().bottom - origin.top : null;
              })
            : [];
        next.push({
          id,
          top: box.top - origin.top - tableBarSpace + 4,
          left: left - origin.left,
          width: origin.right - left >= minimumBarWidth ? Math.max(minimumBarWidth, right - left) : right - left,
          emptyTop: table.bottom - origin.top,
          groups,
        });
      }
      setPlaces(next);
      if (widthsChanged) setWidths(nextWidths);
    };
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measureNow);
    };
    measureNow();
    const stop = editor.onChange(measure);
    const observer = new ResizeObserver(measure);
    if (host.current) observer.observe(host.current);
    const page = host.current?.querySelector(".bn-editor");
    if (page) observer.observe(page);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      stop();
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [editor, host, tables, style, plans, widths]);
  return (
    <>
      <style>{style}</style>
      {places.map((place) => {
        const entry = tables.find((known) => known.id === place.id);
        const rows = shownRows.get(place.id);
        if (!entry || !rows) return null;
        const tableView = view[place.id] ?? emptyTableView;
        const plan = plans.get(place.id);
        const change = (next: TableView) => changeView(place.id, next);
        return (
          <Fragment key={place.id}>
            <TableBar place={place} table={entry.table} view={tableView} rows={rows} me={me} onChange={change} />
            {plan ? (
              <GroupHeaders place={place} table={entry.table} groups={plan.groups} view={tableView} onChange={change} />
            ) : null}
          </Fragment>
        );
      })}
    </>
  );
}
