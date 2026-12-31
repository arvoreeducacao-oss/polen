const quietMs = 60 * 60_000;

export type TimedItem = { id: string; kind: string; at: string };

const spoken: ReadonlySet<string> = new Set(["user", "assistant", "note"]);

export function timeBreaks(items: readonly TimedItem[]): ReadonlySet<string> {
  const breaks = new Set<string>();
  let last: number | null = null;
  for (const item of items) {
    const at = Date.parse(item.at);
    if (Number.isNaN(at)) continue;
    if (item.kind === "started") last = at;
    if (!spoken.has(item.kind)) continue;
    const apart =
      last === null || at - last >= quietMs || new Date(at).toDateString() !== new Date(last).toDateString();
    if (apart) breaks.add(item.id);
    last = Math.max(at, last ?? at);
  }
  return breaks;
}
