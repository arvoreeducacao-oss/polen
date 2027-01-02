import { ChatCircleIcon } from "../../../../components/icons.tsx";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { createContext, useContext, useEffect, useRef, useState, type RefObject } from "react";
import { rowIdAt, rowQuote, type DocumentTable } from "@polen/shared";
import { useI18n } from "../../../../lib/i18n.tsx";
import { tableColumnsOf } from "./table-column-cells.ts";
import { tableRowIdsOf } from "./table-row-ids.ts";

export type RowAnchor = { block: string; row: string; quote: string };

export type RowComments = {
  counts: ReadonlyMap<string, number>;
  focused: string | null;
  focusRequest: number;
  canComment: boolean;
  onOpen: (anchor: RowAnchor) => void;
  onRows: (live: ReadonlySet<string>) => void;
};

export const RowCommentsContext = createContext<RowComments | null>(null);

export function useRowComments(): RowComments | null {
  return useContext(RowCommentsContext);
}

export function rowKey(block: string, row: string): string {
  return `${block}:${row}`;
}

type TableBlock = { id: string; type: string; props: Record<string, unknown>; content: unknown; children?: unknown[] };

type RowEditor = {
  readonly document: unknown[];
  readonly prosemirrorState: { readonly doc: ProseMirrorNode };
  onChange(callback: () => void): () => void;
};

function walkTables(blocks: unknown[], visit: (block: TableBlock) => void): void {
  for (const block of blocks as TableBlock[]) {
    if (block.type === "table") visit(block);
    if (block.children?.length) walkTables(block.children, visit);
  }
}

type Mark = {
  key: string;
  anchor: RowAnchor;
  row: number;
  count: number;
  top: number;
  left: number;
  rowTop: number;
  rowLeft: number;
  rowWidth: number;
  rowHeight: number;
};

const chipInset = 3;
const chipWidth = 38;
const chipGap = 4;
const tableWidgetWidth = 22;

export function RowCommentMarks({
  editor,
  host,
  comments,
}: {
  editor: RowEditor;
  host: RefObject<HTMLElement | null>;
  comments: RowComments;
}) {
  const { t, number } = useI18n();
  const [marks, setMarks] = useState<Mark[]>([]);
  const [hovered, setHovered] = useState<string | null>(null);
  const reported = useRef("");
  const { counts, onRows } = comments;
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const root = host.current;
        if (!root) return;
        const origin = root.getBoundingClientRect();
        const next: Mark[] = [];
        const live = new Set<string>();
        const rowIdsByBlock = tableRowIdsOf(editor.prosemirrorState.doc);
        const columnsByBlock = tableColumnsOf(editor.prosemirrorState.doc);
        walkTables(editor.document, (block) => {
          const table: DocumentTable = {
            ...(block.content as DocumentTable),
            columns: columnsByBlock.get(block.id),
            rowIds: rowIdsByBlock.get(block.id),
          };
          if (!table.headerRows) return;
          const container = root.querySelector<HTMLElement>(`[data-id="${CSS.escape(block.id)}"]`);
          const element = container?.querySelector<HTMLTableElement>("table");
          const bounds = container?.getBoundingClientRect();
          for (let row = table.headerRows; row < table.rows.length; row += 1) {
            const id = rowIdAt(table, row);
            if (!id) continue;
            const key = rowKey(block.id, id);
            live.add(key);
            const line = element?.rows[row];
            if (!line || !bounds) continue;
            const whole = line.getBoundingClientRect();
            const rowLeft = Math.max(whole.left, bounds.left);
            const rowRight = Math.min(whole.right, bounds.right);
            if (whole.height === 0 || rowRight <= rowLeft) continue;
            next.push({
              key,
              anchor: {
                block: block.id,
                row: id,
                quote: rowQuote(table, row) || t("work.document.row.untitled", { number: row - table.headerRows + 1 }),
              },
              row,
              count: counts.get(key) ?? 0,
              top: whole.top - origin.top + chipInset,
              left: Math.min(rowRight - origin.left + tableWidgetWidth + chipGap, origin.width - chipWidth),
              rowTop: whole.top - origin.top,
              rowLeft: rowLeft - origin.left,
              rowWidth: rowRight - rowLeft,
              rowHeight: whole.height,
            });
          }
        });
        setMarks(next);
        const signature = [...live].sort().join(",");
        if (signature !== reported.current) {
          reported.current = signature;
          onRows(live);
        }
      });
    };
    measure();
    const stop = editor.onChange(measure);
    const observer = new ResizeObserver(measure);
    const root = host.current;
    if (root) {
      observer.observe(root);
      root.querySelectorAll(".bn-editor").forEach((element) => observer.observe(element));
      root.addEventListener("pointerenter", measure);
    }
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      cancelAnimationFrame(frame);
      stop();
      observer.disconnect();
      root?.removeEventListener("pointerenter", measure);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [editor, host, counts, onRows, t]);
  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const track = (event: PointerEvent) => {
      const at = root.getBoundingClientRect();
      const x = event.clientX - at.left;
      const y = event.clientY - at.top;
      const over = marks.find(
        (mark) =>
          x >= mark.rowLeft &&
          x <= Math.max(mark.rowLeft + mark.rowWidth, mark.left + chipWidth) &&
          y >= mark.rowTop &&
          y <= mark.rowTop + mark.rowHeight,
      );
      setHovered(over?.key ?? null);
    };
    const leave = () => setHovered(null);
    root.addEventListener("pointermove", track);
    root.addEventListener("pointerleave", leave);
    return () => {
      root.removeEventListener("pointermove", track);
      root.removeEventListener("pointerleave", leave);
    };
  }, [host, marks]);
  const focusedMark = marks.find((mark) => mark.key === comments.focused);
  const focusedBlock = focusedMark?.anchor.block ?? null;
  const focusedRow = focusedMark?.row ?? null;
  const { focusRequest } = comments;
  const scrolledFor = useRef(focusRequest);
  useEffect(() => {
    if (scrolledFor.current === focusRequest || focusedBlock === null || focusedRow === null) return;
    scrolledFor.current = focusRequest;
    const table = host.current?.querySelector<HTMLTableElement>(`[data-id="${CSS.escape(focusedBlock)}"] table`);
    table?.rows[focusedRow]?.scrollIntoView({ block: "center" });
  }, [focusedBlock, focusedRow, focusRequest, host]);
  return (
    <>
      {focusedMark ? (
        <span
          className="document-row-focus"
          aria-hidden="true"
          style={{
            top: focusedMark.rowTop,
            left: focusedMark.rowLeft,
            width: focusedMark.rowWidth,
            height: focusedMark.rowHeight,
          }}
        />
      ) : null}
      {marks.map((mark) => {
        const on = mark.key === comments.focused;
        if (mark.count === 0 && !on && !comments.canComment) return null;
        const idle = mark.count === 0 && !on && mark.key !== hovered;
        const label =
          mark.count > 0 ? t("work.document.row.comments", { count: mark.count }) : t("work.document.row.comment");
        return (
          <button
            key={mark.key}
            type="button"
            className={`document-row-comments${on ? " on" : ""}${mark.count === 0 ? " empty" : ""}${idle ? " idle" : ""}`}
            style={{ top: mark.top, left: mark.left }}
            aria-label={label}
            title={label}
            onClick={() => comments.onOpen(mark.anchor)}
          >
            <ChatCircleIcon size={18} weight="bold" />
            {mark.count > 0 ? <span className="num">{number(mark.count)}</span> : null}
          </button>
        );
      })}
    </>
  );
}
