import { Hono, type Context } from "hono";
import { z } from "zod";
import { DriveId, PutSharedDataBody, SharedDataKey, SharedDataListQuery } from "@polen/shared";
import { parseJson } from "../../http/validation.ts";
import { reply } from "./reply.ts";
import type { ArtifactSharedData } from "./shared-data.ts";

const LocalArtifactId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

type Target = { itemId: string } | { response: Response };

type ItemResolver = (c: Context, data: ArtifactSharedData) => Promise<Target>;

const byDriveItem: ItemResolver = async (c) => {
  const id = DriveId.safeParse(c.req.param("id"));
  return id.success ? { itemId: id.data } : { response: c.json({ error: "not_found" }, 404) };
};

const byLocalArtifact: ItemResolver = async (c, data) => {
  const id = LocalArtifactId.safeParse(c.req.param("id"));
  if (!id.success) return { response: c.json({ error: "not_found" }, 404) };
  const itemId = await data.itemOf(id.data);
  return itemId ? { itemId } : { response: c.json({ error: "not_in_drive" }, 409) };
};

function addRoutes(app: Hono, base: string, resolve: ItemResolver, data: ArtifactSharedData): void {
  const key = (c: Context) => SharedDataKey.safeParse(c.req.param("key"));

  app.get(`${base}/:id/shared-data`, async (c) => {
    const query = SharedDataListQuery.safeParse({ prefix: c.req.query("prefix") });
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const found = await resolve(c, data);
    if ("response" in found) return found.response;
    return reply(c, await data.list(found.itemId, query.data.prefix));
  });

  app.get(`${base}/:id/shared-data/:key`, async (c) => {
    const parsed = key(c);
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const found = await resolve(c, data);
    if ("response" in found) return found.response;
    return reply(c, await data.read(found.itemId, parsed.data));
  });

  app.put(`${base}/:id/shared-data/:key`, async (c) => {
    const parsed = key(c);
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const body = await parseJson(c, PutSharedDataBody);
    const found = await resolve(c, data);
    if ("response" in found) return found.response;
    return reply(c, await data.write(found.itemId, parsed.data, body.value));
  });

  app.delete(`${base}/:id/shared-data/:key`, async (c) => {
    const parsed = key(c);
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const found = await resolve(c, data);
    if ("response" in found) return found.response;
    return reply(c, await data.remove(found.itemId, parsed.data));
  });
}

export function sharedDataRoutes(data: ArtifactSharedData): Hono {
  const app = new Hono();
  addRoutes(app, "/items", byDriveItem, data);
  addRoutes(app, "/artifacts", byLocalArtifact, data);
  return app;
}
