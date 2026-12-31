import { CellValueType, type ICellData, type Univer } from "@univerjs/core";
import { AFTER_CELL_EDIT, BEFORE_CELL_EDIT, SheetInterceptorService } from "@univerjs/sheets";

type Shown = Pick<ICellData, "v" | "t" | "f" | "p">;

const groupedDecimal = /^([-+]?)(\d{1,3}(?:\.\d{3})+),(\d+)(%?)$/;
const groupedWhole = /^[-+]?[1-9]\d{0,2}(?:\.\d{3})+%?$/;
const dotted = /^([-+]?\d+)\.(\d+)(%?)$/;
const shownDecimal = /^-?\d+\.\d+%?$/;
const fewestDecimals = 2;
const mostDecimals = 10;

function groupedPattern(decimals: number): string {
  return `#,##0.${"0".repeat(Math.min(Math.max(decimals, fewestDecimals), mostDecimals))}`;
}

export function readCommaDecimal(typed: string): { text: string; pattern: string | null } | null {
  const text = typed.trim();
  const grouped = groupedDecimal.exec(text);
  if (grouped) {
    const [, sign = "", whole = "", decimals = "", percent = ""] = grouped;
    return {
      text: `${sign}${whole.replaceAll(".", "")},${decimals}${percent}`,
      pattern: percent ? null : groupedPattern(decimals.length),
    };
  }
  const dot = groupedWhole.test(text) ? null : dotted.exec(text);
  return dot ? { text: `${dot[1]},${dot[2]}${dot[3]}`, pattern: null } : null;
}

export function shownWithComma({ v, t, f, p }: Shown): string | null {
  if (f || p || (typeof v !== "number" && t !== CellValueType.NUMBER)) return null;
  const text = String(v);
  return shownDecimal.test(text) ? text.replace(".", ",") : null;
}

const reading = new WeakSet<SheetInterceptorService>();

export function readDecimalsWithComma(univer: Univer): void {
  const service = univer.__getInjector().get(SheetInterceptorService);
  if (reading.has(service)) return;
  reading.add(service);
  const points = service.writeCellInterceptor;
  points.intercept(BEFORE_CELL_EDIT, {
    priority: -1,
    handler: (cell, _, next) => {
      const text = cell ? shownWithComma(cell) : null;
      return next(cell && text !== null ? { ...cell, v: text } : cell);
    },
  });
  points.intercept(AFTER_CELL_EDIT, {
    priority: 1,
    handler: (cell, { workbook }, next) => {
      const read = cell && typeof cell.v === "string" && cell.t == null ? readCommaDecimal(cell.v) : null;
      if (!cell || !read) return next(cell);
      const style = workbook.getStyles().getStyleByCell(cell);
      const formatted = read.pattern && !style?.n?.pattern ? { s: { ...style, n: { pattern: read.pattern } } } : {};
      return next({ ...cell, v: read.text, ...formatted });
    },
  });
}
