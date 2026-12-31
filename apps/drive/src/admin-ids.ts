import { z } from "zod";
import type { Sql } from "@polen/service";

const IdRow = z.object({ id: z.string() });

export async function activeAdminIds(sql: Sql, personIds: string[]): Promise<string[]> {
  if (personIds.length === 0) return [];
  const found = await sql.query("SELECT id FROM people WHERE id = ANY($1) AND role = 'admin' AND active", [personIds]);
  return found.rows.map((row) => IdRow.parse(row).id);
}
