import { Hono } from "hono";
import { DriveId, DriveOpenImportBody } from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveEnv } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import { importOpens, listShortcuts, pinItem, recordOpen, unpinItem } from "./shortcuts.ts";

function itemIdOf(raw: string): string {
  const parsed = DriveId.safeParse(raw);
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

export function shortcutRoutes(sql: Sql, now: () => Date = () => new Date()): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/shortcuts", async (c) => c.json(await listShortcuts(sql, c.get("caller"), now())));

  routes.put("/shortcuts/pins/:id", async (c) =>
    c.json(await pinItem(sql, c.get("caller"), itemIdOf(c.req.param("id")), now())),
  );

  routes.delete("/shortcuts/pins/:id", async (c) => {
    if (!(await unpinItem(sql, c.get("caller"), itemIdOf(c.req.param("id"))))) {
      throw new DriveFailure("not_found", 404);
    }
    return c.json({ removed: true });
  });

  routes.post("/shortcuts/opens/:id", async (c) =>
    c.json(await recordOpen(sql, c.get("caller"), itemIdOf(c.req.param("id")), now())),
  );

  routes.post("/shortcuts/opens", async (c) => {
    const parsed = DriveOpenImportBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json({ imported: await importOpens(sql, c.get("caller"), parsed.data.opens, now()) });
  });

  return routes;
}
