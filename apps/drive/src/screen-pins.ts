import type { Sql } from "@polen/service";

export async function latestPartPins(tx: Sql, fileId: string, names: string[]): Promise<Record<string, number>> {
  if (names.length === 0) return {};
  const result = await tx.query<{ name: string; number: number }>(
    "SELECT name, max(number) AS number FROM screen_parts WHERE file_id = $1 AND name = ANY($2::text[]) GROUP BY name",
    [fileId, names],
  );
  return Object.fromEntries(result.rows.map((row) => [row.name, Number(row.number)]));
}
