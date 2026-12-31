import { z } from "zod";

export const ArtifactChangeUnit = z.enum(["block", "cell", "slide", "shape", "screen", "scene", "line"]);
export type ArtifactChangeUnit = z.infer<typeof ArtifactChangeUnit>;

const Count = z.number().int().min(0);

export const ArtifactChange = z
  .object({ unit: ArtifactChangeUnit, added: Count, changed: Count, removed: Count })
  .strict();
export type ArtifactChange = z.infer<typeof ArtifactChange>;

export type ChangeEntries = Iterable<readonly [string, string]>;

export function artifactChangeBetween(
  unit: ArtifactChangeUnit,
  before: ChangeEntries,
  after: ChangeEntries,
): ArtifactChange {
  const previous = new Map(before);
  const seen = new Set<string>();
  let added = 0;
  let changed = 0;
  for (const [id, signature] of after) {
    seen.add(id);
    const old = previous.get(id);
    if (old === undefined) added += 1;
    else if (old !== signature) changed += 1;
  }
  let removed = 0;
  for (const id of previous.keys()) if (!seen.has(id)) removed += 1;
  return { unit, added, changed, removed };
}

export function lineChangeBetween(before: string, after: string): ArtifactChange {
  const lines = (text: string) => text.replace(/\r\n?/g, "\n").split("\n");
  const pool = new Map<string, number>();
  for (const line of lines(before)) pool.set(line, (pool.get(line) ?? 0) + 1);
  let unmatched = 0;
  for (const line of lines(after)) {
    const left = pool.get(line) ?? 0;
    if (left > 0) pool.set(line, left - 1);
    else unmatched += 1;
  }
  const gone = [...pool.values()].reduce((sum, count) => sum + count, 0);
  const changed = Math.min(unmatched, gone);
  return { unit: "line", added: unmatched - changed, changed, removed: gone - changed };
}

export function signatureOf(value: unknown, skip: readonly string[] = []): string {
  if (typeof value !== "object" || value === null || skip.length === 0) return JSON.stringify(value);
  return JSON.stringify(Object.fromEntries(Object.entries(value).filter(([key]) => !skip.includes(key))));
}
