import { z } from "zod";
import type { Sql } from "@polen/service";
import { appendAudit } from "./audit.ts";
import { heldCondition } from "./held-sql.ts";

export const departureGraceDays = 14;
export const departureLockKey = 7_301_444;

const dayMs = 24 * 60 * 60 * 1000;

const DepartedRow = z.object({
  id: z.string(),
  manager_id: z.string().nullable(),
  manager_active: z.boolean().nullable(),
});
const IdRow = z.object({ id: z.string() });

export type TransferSummary = { people: number; items: number; waiting: number };

export async function transferDepartedItems(sql: Sql, now: () => Date = () => new Date()): Promise<TransferSummary> {
  return sql.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [departureLockKey]);
    const cutoff = new Date(now().getTime() - departureGraceDays * dayMs).toISOString();
    const departed = await tx.query(
      `SELECT p.id, p.manager_id, m.active AS manager_active
       FROM people p LEFT JOIN people m ON m.id = p.manager_id
       WHERE NOT p.active AND p.inactive_since <= $1
         AND EXISTS (SELECT 1 FROM items i WHERE i.owner_id = p.id AND NOT ${heldCondition("i")})
       ORDER BY p.inactive_since, p.id`,
      [cutoff],
    );
    const admin = await tx.query(
      "SELECT id FROM people WHERE active AND role = 'admin' ORDER BY created_at, id LIMIT 1",
    );
    const fallback = admin.rows[0] ? IdRow.parse(admin.rows[0]).id : null;
    const summary: TransferSummary = { people: 0, items: 0, waiting: 0 };
    for (const raw of departed.rows) {
      const person = DepartedRow.parse(raw);
      const toManager = person.manager_id !== null && person.manager_active === true;
      const target = toManager ? person.manager_id : fallback;
      if (!target || target === person.id) {
        summary.waiting += 1;
        continue;
      }
      const moved = await tx.query(
        `UPDATE items i SET owner_id = $2 WHERE i.owner_id = $1 AND NOT ${heldCondition("i")} RETURNING i.id`,
        [person.id, target],
      );
      summary.people += 1;
      summary.items += moved.rows.length;
      await appendAudit(tx, {
        actorId: null,
        deviceId: null,
        action: "item.transferred",
        itemId: null,
        details: { from: person.id, to: target, items: moved.rows.length, reason: toManager ? "manager" : "admin" },
      });
    }
    return summary;
  });
}
