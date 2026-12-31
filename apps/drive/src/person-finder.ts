import { z } from "zod";
import type { Sql } from "@polen/service";
import type { PersonFinder } from "@polen/shared/document-edit";

export type FoundPerson = { personId: string; name: string };

const PersonRow = z.object({ id: z.string(), name: z.string() });

const maxNameLength = 200;

function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

async function onlyPerson(sql: Sql, where: string, value: string): Promise<FoundPerson | null | "ambiguous"> {
  const result = await sql.query(
    `SELECT id, COALESCE(name, email) AS name FROM people WHERE active AND NOT is_agent AND (${where}) LIMIT 2`,
    [value],
  );
  const rows = result.rows.map((raw) => PersonRow.parse(raw));
  const [only, other] = rows;
  if (other) return "ambiguous";
  return only ? { personId: only.id, name: only.name } : null;
}

export function directoryPersonFinder(sql: Sql): PersonFinder {
  return async (name) => {
    const wanted = name.trim().slice(0, maxNameLength);
    if (!wanted) return null;
    const exact = await onlyPerson(sql, "lower(name) = lower($1) OR lower(email) = lower($1)", wanted);
    if (exact === "ambiguous") return null;
    if (exact) return exact;
    const partial = await onlyPerson(sql, "name ILIKE $1 OR email ILIKE $1", containsPattern(wanted));
    return partial === "ambiguous" ? null : partial;
  };
}

export type RememberingPersonFinder = { find: PersonFinder; remembered: PersonFinder };

export function rememberingPersonFinder(find: PersonFinder): RememberingPersonFinder {
  const known = new Map<string, FoundPerson | null>();
  return {
    find: async (name) => {
      const key = name.trim().toLowerCase();
      if (!known.has(key)) known.set(key, await find(name));
      return known.get(key) ?? null;
    },
    remembered: (name) => Promise.resolve(known.get(name.trim().toLowerCase()) ?? null),
  };
}
