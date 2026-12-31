import {
  formatValue,
  isWidgetFormat,
  numberOf,
  valueAt,
  widgetFormats,
  type WidgetClock,
  type WidgetFormat,
} from "./values.ts";

export type WidgetScope = {
  row: unknown;
  rows: readonly unknown[];
  result: unknown;
  clock: WidgetClock;
  words: Record<string, string>;
  problems: Set<string>;
};

type Slot = { expression: string; format: { name: WidgetFormat; argument: string | null } | null };

const slotPattern = /\{([^{}]+)\}/g;
const onlySlot = /^\{([^{}]+)\}$/;
const maxFilled = 120;

function readSlot(content: string, problems: Set<string>): Slot {
  const bar = content.indexOf("|");
  if (bar < 0) return { expression: content.trim(), format: null };
  const expression = content.slice(0, bar).trim();
  const [name = "", argument] = content
    .slice(bar + 1)
    .split(":")
    .map((part) => part.trim());
  if (isWidgetFormat(name)) return { expression, format: { name, argument: argument || null } };
  problems.add(`"${name}" is not a format. Use one of: ${widgetFormats.join(", ")}.`);
  return { expression, format: null };
}

export function missingField(path: string): string {
  return `The field "${path}" is not in the data.`;
}

function aggregate(expression: string, scope: WidgetScope): unknown {
  const space = expression.indexOf(" ");
  const name = space < 0 ? expression : expression.slice(0, space);
  const rest = space < 0 ? "" : expression.slice(space + 1).trim();
  if (name === "#count") {
    if (!rest) return scope.rows.length;
    const sign = rest.indexOf("=");
    if (sign < 0) return scope.rows.filter((row) => !isBlank(valueAt(row, rest))).length;
    const path = rest.slice(0, sign).trim();
    const wanted = rest.slice(sign + 1).trim();
    return scope.rows.filter((row) => String(valueAt(row, path)) === wanted).length;
  }
  if (name === "#first") return scope.rows.length > 0 ? valueAt(scope.rows[0], rest) : null;
  const numbers = scope.rows.flatMap((row) => numberOf(valueAt(row, rest)) ?? []);
  if (name === "#sum") return numbers.reduce((total, value) => total + value, 0);
  if (numbers.length === 0 && ["#avg", "#min", "#max"].includes(name)) return null;
  if (name === "#avg") return numbers.reduce((total, value) => total + value, 0) / numbers.length;
  if (name === "#min") return Math.min(...numbers);
  if (name === "#max") return Math.max(...numbers);
  scope.problems.add(`"{${expression}}" is not known. Use #count, #sum, #avg, #min, #max or #first.`);
  return null;
}

export function isBlank(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0)
  );
}

function slotValue(slot: Slot, scope: WidgetScope): unknown {
  if (slot.expression.startsWith("#")) return aggregate(slot.expression, scope);
  const fromRow = scope.row === undefined ? undefined : valueAt(scope.row, slot.expression);
  const value = fromRow === undefined ? valueAt(scope.result, slot.expression) : fromRow;
  if (value === undefined && !scope.rows.some((row) => valueAt(row, slot.expression) !== undefined))
    scope.problems.add(missingField(slot.expression));
  return value;
}

export function fillText(template: string, scope: WidgetScope): string {
  const filled = template.replace(slotPattern, (_, content: string) => {
    const slot = readSlot(content, scope.problems);
    return formatValue(slotValue(slot, scope), slot.format, scope.clock, scope.words);
  });
  const text = filled
    .replace(/\s+/g, " ")
    .replace(/^[\s·,|-]+|[\s·,|]+$/g, "")
    .trim();
  return text.length > maxFilled ? `${text.slice(0, maxFilled - 1).trimEnd()}…` : text;
}

export function fillNumber(template: string, scope: WidgetScope): number | null {
  const slot = onlySlot.exec(template.trim())?.[1];
  if (slot) return numberOf(slotValue(readSlot(slot, scope.problems), scope));
  return numberOf(template);
}

export function fillLink(template: string, scope: WidgetScope): string | null {
  let blank = false;
  const address = template.trim().replace(slotPattern, (_, content: string, at: number) => {
    const value = slotValue(readSlot(content, scope.problems), scope);
    if (isBlank(value) || typeof value === "object") {
      blank = true;
      return "";
    }
    return at === 0 ? String(value) : encodeURIComponent(String(value));
  });
  if (blank) return null;
  try {
    const url = new URL(address);
    if (url.protocol === "https:" && !url.username && !url.password) return url.toString();
  } catch {
    scope.problems.add(`"${address.slice(0, 80)}" is not a full link.`);
    return null;
  }
  scope.problems.add("A link in a widget must start with https.");
  return null;
}
