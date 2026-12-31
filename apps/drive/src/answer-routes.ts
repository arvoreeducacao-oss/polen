import { Hono } from "hono";
import { DriveAnswerReadQuery, DriveAnswerSearchQuery, DriveId } from "@polen/shared";
import type { Sql } from "@polen/service";
import { answerImage, answerRead, answerSearch, answerStatus } from "./answers.ts";
import type { DriveEnv } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure } from "./items.ts";

export function answerRoutes(sql: Sql, blobs: BlobStore): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/answers/status", async (c) => c.json(await answerStatus(sql)));

  routes.get("/answers/search", async (c) => {
    const query = DriveAnswerSearchQuery.safeParse({
      q: c.req.query("q"),
      kinds: c.req.queries("kind") ?? [],
      limit: c.req.query("limit"),
    });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json({ results: await answerSearch(sql, c.get("caller"), query.data) });
  });

  routes.get("/answers/items/:id", async (c) => {
    const id = DriveId.safeParse(c.req.param("id"));
    if (!id.success) throw new DriveFailure("not_found", 404);
    const query = DriveAnswerReadQuery.safeParse({
      offset: c.req.query("offset"),
      view: c.req.query("view"),
      find: c.req.query("find"),
    });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json(await answerRead(sql, blobs, c.get("caller"), id.data, query.data));
  });

  routes.get("/answers/items/:id/image", async (c) => {
    const id = DriveId.safeParse(c.req.param("id"));
    if (!id.success) throw new DriveFailure("not_found", 404);
    const image = await answerImage(sql, blobs, c.get("caller"), id.data);
    return new Response(image.blob.body, {
      status: 200,
      headers: {
        "content-type": image.mediaType,
        "content-length": String(image.blob.size),
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'",
      },
    });
  });

  return routes;
}
