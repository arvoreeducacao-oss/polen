import { Design, designLimits, type DesignFrame } from "./design.ts";

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, inner]) => inner !== undefined)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, inner]) => [key, sorted(inner)]),
    );
  }
  return value;
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(sorted(left)) === JSON.stringify(sorted(right));
}

function mergeById<Entry extends { id: string }>(
  base: readonly Entry[],
  wanted: readonly Entry[],
  current: readonly Entry[],
): Entry[] | null {
  const baseById = new Map(base.map((entry) => [entry.id, entry]));
  const wantedById = new Map(wanted.map((entry) => [entry.id, entry]));
  let merged = [...current];
  for (const [id, before] of baseById) {
    const after = wantedById.get(id);
    if (after && same(before, after)) continue;
    const now = merged.find((entry) => entry.id === id);
    if (!after && !now) continue;
    if (after && now && same(after, now)) continue;
    if (!now || !same(before, now)) return null;
    merged = after
      ? merged.map((entry) => (entry.id === id ? after : entry))
      : merged.filter((entry) => entry.id !== id);
  }
  for (const entry of wanted) {
    if (baseById.has(entry.id)) continue;
    const existing = merged.find((other) => other.id === entry.id);
    if (existing && !same(existing, entry)) return null;
    if (!existing) merged.push(entry);
  }
  return merged;
}

function mergeValue<Value>(base: Value, wanted: Value, current: Value): { value: Value } | null {
  if (same(base, wanted)) return { value: current };
  if (!same(base, current) && !same(wanted, current)) return null;
  return { value: wanted };
}

function freeNumber(used: ReadonlySet<number>): number {
  const highest = Math.max(0, ...used);
  if (highest < designLimits.frameNumber) return highest + 1;
  let free = 1;
  while (used.has(free)) free += 1;
  return free;
}

function withFreeNumbers(frames: readonly DesignFrame[], added: ReadonlySet<string>): DesignFrame[] | null {
  const kept = frames.filter((frame) => !added.has(frame.id)).map((frame) => frame.number ?? 0);
  const used = new Set(kept);
  if (used.size !== kept.length) return null;
  return frames.map((frame) => {
    if (!added.has(frame.id)) return frame;
    if (frame.number !== undefined && !used.has(frame.number)) {
      used.add(frame.number);
      return frame;
    }
    const number = freeNumber(used);
    used.add(number);
    return { ...frame, number };
  });
}

export function mergeDesignChange(base: Design, wanted: Design, current: Design): Design | null {
  const css = mergeValue(base.css, wanted.css, current.css);
  const start = mergeValue(base.start, wanted.start, current.start);
  const sections = mergeById(base.sections ?? [], wanted.sections ?? [], current.sections ?? []);
  const components = mergeById(base.components ?? [], wanted.components ?? [], current.components ?? []);
  const prototypes = mergeById(base.prototypes ?? [], wanted.prototypes ?? [], current.prototypes ?? []);
  const frames = mergeById(base.frames, wanted.frames, current.frames);
  if (!css || !start || !sections || !components || !prototypes || !frames) return null;
  const inBaseOrRoom = new Set([...base.frames, ...current.frames].map((frame) => frame.id));
  const added = new Set(frames.filter((frame) => !inBaseOrRoom.has(frame.id)).map((frame) => frame.id));
  const numbered = withFreeNumbers(frames, added);
  if (!numbered) return null;
  const merged = Design.safeParse({
    ...current,
    css: css.value,
    start: start.value,
    ...(sections.length > 0 || current.sections ? { sections } : {}),
    ...(components.length > 0 || current.components ? { components } : {}),
    ...(prototypes.length > 0 || current.prototypes ? { prototypes } : {}),
    frames: numbered,
  });
  return merged.success ? merged.data : null;
}
