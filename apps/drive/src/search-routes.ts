import { Hono } from "hono";
import { DriveSearchQuery } from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveEnv } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import { searchDrive } from "./search.ts";

export function searchRoutes(sql: Sql): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/search", async (c) => {
    const query = DriveSearchQuery.safeParse({
      q: c.req.query("q"),
      kinds: c.req.queries("kind") ?? [],
      ownerId: c.req.query("ownerId"),
      folderId: c.req.query("folderId"),
      modifiedAfter: c.req.query("modifiedAfter"),
      modifiedBefore: c.req.query("modifiedBefore"),
      limit: c.req.query("limit"),
    });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json({ results: await searchDrive(sql, c.get("caller"), query.data) });
  });

  return routes;
}
