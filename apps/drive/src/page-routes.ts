import { Hono } from "hono";
import { DriveAlias, DriveId, PublishPageBody, SetStatusBody } from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveEnv } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { openAlias } from "./imports.ts";
import { DriveFailure } from "./items.ts";
import { publishPage } from "./pages.ts";
import { setStatus, statusHistory } from "./statuses.ts";

function itemId(value: string | undefined): string {
  const parsed = DriveId.safeParse(value);
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

export function pageRoutes(sql: Sql, blobs: BlobStore): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.post("/pages/publish", async (c) => {
    const parsed = PublishPageBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    const published = await publishPage(sql, blobs, c.get("caller"), parsed.data);
    return c.json(published, published.created ? 201 : 200);
  });

  routes.get("/items/:id/status", async (c) =>
    c.json(await statusHistory(sql, c.get("caller"), itemId(c.req.param("id")))),
  );

  routes.put("/items/:id/status", async (c) => {
    const id = itemId(c.req.param("id"));
    const parsed = SetStatusBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json(await setStatus(sql, c.get("caller"), id, parsed.data));
  });

  routes.get("/aliases/:alias", async (c) => {
    const alias = DriveAlias.safeParse(c.req.param("alias"));
    if (!alias.success) throw new DriveFailure("not_found", 404);
    return c.json({ item: await openAlias(sql, c.get("caller"), alias.data) });
  });

  return routes;
}
