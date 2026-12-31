import { CellValueType, type ICellData } from "@univerjs/core";

export type Keyboard = "numbers" | "letters";
export type Reference = { start: number; end: number };

type Written = Pick<ICellData, "v" | "f" | "si" | "p" | "t">;

const nothing: Written = { v: null, f: null, si: null, p: null, t: undefined };
const quoted = /("(?:[^"]|"")*"?|'(?:[^']|'')*'?!?)/;
const calls = /[A-Za-z_][\w.]*(?=\s*\()/g;
const places = /(?<![\w.$!])\$?[A-Za-z]{1,3}\$?\d+(?![\w(!])|(?<![\w.$!])\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w(!])/g;
const words = /(?<![\w.$!])(?:true|false)(?![\w(!])/gi;
const opensPlace = /[=(+\-*/^&<>,;:]\s*$/;

export function tidyFormula(typed: string): string {
  const upper = (part: string) => part.toUpperCase();
  return typed
    .split(quoted)
    .map((part, index) =>
      index % 2 === 1 ? part : part.replace(calls, upper).replace(places, upper).replace(words, upper),
    )
    .join("");
}

export function typedCell(
  typed: string,
  { asText, missingBrackets }: { asText: boolean; missingBrackets: (formula: string) => number },
): Written {
  if (typed === "") return nothing;
  if (asText) return { ...nothing, v: typed, t: CellValueType.STRING };
  if (typed.startsWith("=") && typed.length > 1) {
    const formula = tidyFormula(typed);
    return { ...nothing, f: `${formula}${")".repeat(Math.max(0, missingBrackets(formula)))}` };
  }
  if (typed.startsWith("'") && typed.length > 1) {
    return { ...nothing, v: typed.slice(1), t: CellValueType.FORCE_STRING };
  }
  return { ...nothing, v: /^(true|false)$/i.test(typed) ? typed.toUpperCase() : typed };
}

export function cellText(cell: ICellData | null | undefined, formula: string): string {
  if (formula) return formula;
  if (!cell) return "";
  if (cell.f) return cell.f;
  const rich = cell.p?.body?.dataStream;
  if (rich !== undefined) return rich.replace(/\r\n$/, "").replace(/\r/g, "\n");
  if (cell.v === null || cell.v === undefined) return "";
  if (cell.t === CellValueType.BOOLEAN) return Number(cell.v) === 1 ? "TRUE" : "FALSE";
  return String(cell.v);
}

export function keyboardFor(
  cell: { text: string; isNumber: boolean; isFormula: boolean },
  above: { isNumber: boolean } | null,
): Keyboard {
  if (cell.isFormula) return "letters";
  if (cell.text === "") return above?.isNumber ? "numbers" : "letters";
  return cell.isNumber ? "numbers" : "letters";
}

function insideQuotes(text: string): boolean {
  return (text.split('"').length - 1) % 2 === 1;
}

export function pointsAtCells(text: string, caret: number, last: Reference | null): boolean {
  if (!text.startsWith("=")) return false;
  if (last !== null && last.end === caret) return true;
  const before = text.slice(0, caret);
  return opensPlace.test(before) && !insideQuotes(before);
}

export function withReference(
  text: string,
  caret: number,
  reference: string,
  last: Reference | null,
): { text: string; last: Reference } {
  const start = last !== null && last.end === caret ? last.start : caret;
  const end = start + reference.length;
  return { text: `${text.slice(0, start)}${reference}${text.slice(caret)}`, last: { start, end } };
}
