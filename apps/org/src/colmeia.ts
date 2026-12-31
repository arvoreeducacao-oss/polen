import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import type { Sql } from "@polen/service";
import { ColmeiaDirectoryBody, ColmeiaPushRefused, syncColmeiaDirectory } from "./colmeia-directory.ts";

export const colmeiaKeyHeader = "x-api-key";

const UserRow = z.object({
  id: z.string(),
  email: z.string().nullable(),
  name: z.string().nullable(),
  active: z.boolean(),
});

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function colmeiaKeyMatches(expected: string | null, given: string | undefined): boolean {
  if (!expected || !given) return false;
  return timingSafeEqual(digest(expected), digest(given));
}

export async function colmeiaUsers(sql: Sql) {
  const result = await sql.query(
    `SELECT id, email, name, active FROM org_people
     WHERE NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = org_people.id)
     ORDER BY id`,
  );
  return result.rows.map((row) => UserRow.parse(row));
}

export function colmeiaRoutes(deps: {
  sql: Sql;
  apiKey: string | null;
  directoryKey?: string | null;
  groupPrefix?: string;
}): Hono {
  const app = new Hono();
  app.get("/users", async (c) => {
    if (!colmeiaKeyMatches(deps.apiKey, c.req.header(colmeiaKeyHeader))) {
      return c.json({ error: "signed_out" }, 401);
    }
    return c.json({ users: await colmeiaUsers(deps.sql) });
  });
  app.put("/directory", async (c) => {
    if (!colmeiaKeyMatches(deps.directoryKey ?? null, c.req.header(colmeiaKeyHeader))) {
      return c.json({ error: "signed_out" }, 401);
    }
    const parsed = ColmeiaDirectoryBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    try {
      const result = await syncColmeiaDirectory(deps.sql, {
        entries: parsed.data.people,
        groupPrefix: deps.groupPrefix ?? "",
      });
      process.stderr.write(
        `polen-org: colmeia directory applied matched=${result.matched} added=${result.membersAdded} removed=${result.membersRemoved} managers=${result.managersChanged} conflicts=${result.nameConflicts}\n`,
      );
      return c.json({ applied: result });
    } catch (error) {
      if (!(error instanceof ColmeiaPushRefused)) throw error;
      process.stderr.write(
        `polen-org: colmeia directory refused areasLost=${error.upheaval.areasLost} areasMoved=${error.upheaval.areasMoved} managersLost=${error.upheaval.managersLost}\n`,
      );
      return c.json({ error: "too_many_changes", ...error.upheaval }, 409);
    }
  });
  return app;
}
