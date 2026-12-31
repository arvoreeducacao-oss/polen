import { Hono } from "hono";
import {
  AddCommentBody,
  DriveId,
  DriveMentionQuery,
  EditCommentBody,
  ResolveCommentBody,
  ShiftCellCommentsBody,
  maxDriveCommentImages,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveEnv } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import {
  addComment,
  deleteComment,
  editComment,
  listComments,
  mentionable,
  pendingMentions,
  readCommentImage,
  resolveComment,
  shiftCellComments,
} from "./comments.ts";
import { DriveFailure } from "./items.ts";
import { silentNotifier, type DriveNotifier } from "./notify.ts";

function id(value: string | undefined): string {
  const parsed = DriveId.safeParse(value);
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

export function commentRoutes(sql: Sql, store: BlobStore, notifier: DriveNotifier = silentNotifier): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/items/:id/comments", async (c) =>
    c.json(await listComments(sql, c.get("caller"), id(c.req.param("id")))),
  );

  routes.get("/items/:id/mentionable", async (c) => {
    const query = DriveMentionQuery.safeParse({ q: c.req.query("q") });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json(await mentionable(sql, c.get("caller"), id(c.req.param("id")), query.data.q));
  });

  routes.post("/items/:id/comments", async (c) => {
    const parsed = AddCommentBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json(await addComment(sql, c.get("caller"), id(c.req.param("id")), parsed.data, notifier), 201);
  });

  routes.post("/items/:id/comments/cell-shifts", async (c) => {
    const parsed = ShiftCellCommentsBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json(await shiftCellComments(sql, c.get("caller"), id(c.req.param("id")), parsed.data.shifts));
  });

  routes.post("/items/:id/comments/:commentId/resolve", async (c) => {
    const parsed = ResolveCommentBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json(
      await resolveComment(
        sql,
        c.get("caller"),
        id(c.req.param("id")),
        id(c.req.param("commentId")),
        parsed.data.reopen,
      ),
    );
  });

  routes.patch("/items/:id/comments/:commentId", async (c) => {
    const parsed = EditCommentBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json(
      await editComment(sql, c.get("caller"), id(c.req.param("id")), id(c.req.param("commentId")), parsed.data),
    );
  });

  routes.get("/items/:id/comments/:commentId/images/:position", async (c) => {
    const position = Number(c.req.param("position"));
    if (!Number.isInteger(position) || position < 0 || position >= maxDriveCommentImages) {
      throw new DriveFailure("not_found", 404);
    }
    const image = await readCommentImage(
      sql,
      store,
      c.get("caller"),
      id(c.req.param("id")),
      id(c.req.param("commentId")),
      position,
    );
    return new Response(image.blob.body, {
      headers: {
        "content-type": image.mediaType,
        "content-length": String(image.blob.size),
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'",
      },
    });
  });

  routes.get("/mentions/pending", async (c) => c.json(await pendingMentions(sql, c.get("caller"))));

  routes.delete("/items/:id/comments/:commentId", async (c) => {
    await deleteComment(sql, c.get("caller"), id(c.req.param("id")), id(c.req.param("commentId")));
    return c.json({ deleted: true });
  });

  return routes;
}
