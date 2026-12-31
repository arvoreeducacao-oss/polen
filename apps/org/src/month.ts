function zonedParts(instant: number, timeZone: string): Record<string, number> {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(instant));
  const values: Record<string, number> = {};
  for (const part of parts) if (part.type !== "literal") values[part.type] = Number(part.value);
  return values;
}

function offsetAt(instant: number, timeZone: string): number {
  const parts = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(
    parts.year ?? 1970,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  return asUtc - Math.floor(instant / 1000) * 1000;
}

function instantOfLocalMidnight(localMidnight: number, timeZone: string): Date {
  let guess = localMidnight - offsetAt(localMidnight, timeZone);
  guess = localMidnight - offsetAt(guess, timeZone);
  return new Date(guess);
}

export function monthStartAfter(instant: number, timeZone: string): Date {
  const parts = zonedParts(instant, timeZone);
  const year = parts.year ?? 1970;
  const month = parts.month ?? 1;
  return instantOfLocalMidnight(Date.UTC(month === 12 ? year + 1 : year, month === 12 ? 0 : month, 1), timeZone);
}

export function dayStartAfter(instant: number, timeZone: string): Date {
  const parts = zonedParts(instant, timeZone);
  return instantOfLocalMidnight(Date.UTC(parts.year ?? 1970, (parts.month ?? 1) - 1, (parts.day ?? 1) + 1), timeZone);
}

export function monthAndDay(instant: number, timeZone: string): { month: string; day: string } {
  const parts = zonedParts(instant, timeZone);
  const month = `${String(parts.year ?? 1970).padStart(4, "0")}-${String(parts.month ?? 1).padStart(2, "0")}`;
  return { month, day: `${month}-${String(parts.day ?? 1).padStart(2, "0")}` };
}
