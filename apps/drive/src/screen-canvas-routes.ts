import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  CreatePageBody,
  DriveId,
  MoveSectionBody,
  ScreenKey,
  UpdatePageBody,
  WriteBoardBody,
  WriteGuideBody,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import type { BlobStore } from "./blob-store.ts";
import type { DriveEnv } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import { BoardOpsError, readBoard, readBoardImage, writeBoard } from "./screen-boards.ts";
import { readGuide, writeGuide } from "./screen-guide.ts";
import { createPage, deletePage, listPages, moveSection, updatePage } from "./screen-pages.ts";

const Since = z.coerce.number().int().nonnegative();

async function body<T>(c: Context<DriveEnv>, schema: z.ZodType<T>): Promise<T> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new DriveFailure("invalid", 400);
  return parsed.data;
}

function fileId(c: Context<DriveEnv>): string {
  const parsed = DriveId.safeParse(c.req.param("id"));
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

function keyParam(c: Context<DriveEnv>, name: "page" | "section"): string {
  const parsed = ScreenKey.safeParse(c.req.param(name));
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

async function boardWork<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof BoardOpsError) {
      throw error.kind === "full" ? new DriveFailure("storage_full", 413) : new DriveFailure("invalid", 400);
    }
    throw error;
  }
}

export function screenCanvasRoutes(sql: Sql, store: BlobStore): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/screens-files/:id/guide", async (c) => c.json(await readGuide(sql, c.get("caller"), fileId(c))));

  routes.put("/screens-files/:id/guide", async (c) =>
    c.json(await writeGuide(sql, c.get("caller"), fileId(c), await body(c, WriteGuideBody))),
  );

  routes.get("/screens-files/:id/pages", async (c) => c.json(await listPages(sql, c.get("caller"), fileId(c))));

  routes.post("/screens-files/:id/pages", async (c) =>
    c.json(await createPage(sql, c.get("caller"), fileId(c), await body(c, CreatePageBody)), 201),
  );

  routes.patch("/screens-files/:id/pages/:page", async (c) =>
    c.json(await updatePage(sql, c.get("caller"), fileId(c), keyParam(c, "page"), await body(c, UpdatePageBody))),
  );

  routes.delete("/screens-files/:id/pages/:page", async (c) =>
    c.json(await deletePage(sql, c.get("caller"), fileId(c), keyParam(c, "page"))),
  );

  routes.put("/screens-files/:id/sections/:section/page", async (c) => {
    const input = await body(c, MoveSectionBody);
    return c.json(await moveSection(sql, c.get("caller"), fileId(c), keyParam(c, "section"), input.page));
  });

  routes.get("/screens-files/:id/boards/:page", async (c) => {
    const since = c.req.query("since");
    const parsed = since === undefined ? undefined : Since.safeParse(since);
    const page = keyParam(c, "page");
    return c.json(
      await boardWork(() =>
        readBoard(sql, c.get("caller"), fileId(c), page, parsed?.success ? parsed.data : undefined),
      ),
    );
  });

  routes.post("/screens-files/:id/boards/:page", async (c) => {
    const input = await body(c, WriteBoardBody);
    const page = keyParam(c, "page");
    return c.json(await boardWork(() => writeBoard(sql, store, c.get("caller"), fileId(c), page, input.ops)));
  });

  routes.get("/screens-files/:id/boards/:page/images/:file", async (c) => {
    const page = keyParam(c, "page");
    const image = await readBoardImage(sql, store, c.get("caller"), fileId(c), page, c.req.param("file"));
    return new Response(new Uint8Array(image.bytes), {
      status: 200,
      headers: {
        "content-type": image.mediaType,
        "content-length": String(image.bytes.byteLength),
        "content-security-policy": "sandbox; default-src 'none'",
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=31536000, immutable",
      },
    });
  });

  return routes;
}
