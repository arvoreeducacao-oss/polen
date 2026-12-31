export type RequestFact = { name: string; value: string };
export type RequestShape = { text: string; facts: RequestFact[]; cut: boolean };

const factsShown = 4;
const longText = 220;
const longValue = 80;
const linesShown = 5;

function parsedObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function factName(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === "";
}

export function requestShape(detail: string): RequestShape {
  const whole = detail.trim();
  const start = whole.startsWith("{") ? 0 : whole.indexOf("\n{") + 1;
  const input = start > 0 || whole.startsWith("{") ? parsedObject(whole.slice(start)) : null;
  const text = input ? whole.slice(0, start).trim() : whole;
  const textCut = text.length > longText || text.split("\n").length > linesShown;
  if (!input) return { text, facts: [], cut: textCut };
  const given = Object.entries(input).filter(([, value]) => !isEmpty(value));
  const facts = given
    .filter(([, value]) => ["string", "number", "boolean"].includes(typeof value))
    .slice(0, factsShown)
    .map(([key, value]) => ({ name: factName(key), value: String(value).trim() }));
  const valueCut = facts.some(({ value }) => value.length > longValue || value.includes("\n"));
  return { text, facts, cut: textCut || valueCut || given.length > facts.length };
}
