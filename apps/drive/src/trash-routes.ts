import { Hono } from "hono";
import { DriveId, TrashItemsBody } from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveEnv } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import { listTrash, restoreItem, trashItems } from "./trash.ts";

export function trashRoutes(sql: Sql): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/trash", async (c) => c.json(await listTrash(sql, c.get("caller"))));

  routes.post("/trash", async (c) => {
    const parsed = TrashItemsBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json(await trashItems(sql, c.get("caller"), parsed.data.itemIds));
  });

  routes.post("/trash/:id/restore", async (c) => {
    const id = DriveId.safeParse(c.req.param("id"));
    if (!id.success) throw new DriveFailure("not_found", 404);
    return c.json(await restoreItem(sql, c.get("caller"), id.data));
  });

  return routes;
}
