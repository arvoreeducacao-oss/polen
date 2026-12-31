import { Hono } from "hono";
import { DriveId, PutSharedDataBody, SharedDataKey, SharedDataListQuery } from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveEnv } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import { listSharedData, readSharedData, removeSharedData, writeSharedData } from "./shared-data.ts";

function itemId(value: string | undefined): string {
  const parsed = DriveId.safeParse(value);
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

function dataKey(value: string | undefined): string {
  const parsed = SharedDataKey.safeParse(value);
  if (!parsed.success) throw new DriveFailure("invalid", 400);
  return parsed.data;
}

export function sharedDataRoutes(sql: Sql): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/items/:id/shared-data", async (c) => {
    const query = SharedDataListQuery.safeParse({ prefix: c.req.query("prefix") });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json(await listSharedData(sql, c.get("caller"), itemId(c.req.param("id")), query.data.prefix));
  });

  routes.get("/items/:id/shared-data/:key", async (c) =>
    c.json(await readSharedData(sql, c.get("caller"), itemId(c.req.param("id")), dataKey(c.req.param("key")))),
  );

  routes.put("/items/:id/shared-data/:key", async (c) => {
    const id = itemId(c.req.param("id"));
    const key = dataKey(c.req.param("key"));
    const parsed = PutSharedDataBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json(await writeSharedData(sql, c.get("caller"), id, key, parsed.data.value));
  });

  routes.delete("/items/:id/shared-data/:key", async (c) =>
    c.json(await removeSharedData(sql, c.get("caller"), itemId(c.req.param("id")), dataKey(c.req.param("key")))),
  );

  return routes;
}
