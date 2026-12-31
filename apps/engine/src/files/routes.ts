import { Hono } from "hono";
import { z } from "zod";
import { FileKind } from "@polen/shared";
import { fileResponseHeaders } from "../http/file-headers.ts";
import { maxUploadBytes, type FileService } from "./service.ts";

const LibraryQuery = z.object({
  query: z.string().max(200).optional(),
  kind: FileKind.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export function fileRoutes(service: FileService): Hono {
  const app = new Hono();

  app.post("/", async (c) => {
    const length = Number(c.req.header("content-length") ?? "0");
    if (length > maxUploadBytes + 64 * 1024) return c.json({ error: "too_large" }, 413);
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") return c.json({ error: "missing_file" }, 400);
    if (file.size > maxUploadBytes) return c.json({ error: "too_large" }, 413);
    const stored = await service.save({
      name: file.name,
      mime: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    return c.json({ file: { id: stored.id, name: stored.name, mime: stored.mime, size: stored.size } }, 201);
  });

  app.get("/", async (c) => {
    const query = LibraryQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_query" }, 400);
    return c.json({ files: await service.library(query.data) });
  });

  app.get("/:id/cover", async (c) => {
    const cover = await service.cover(c.req.param("id"));
    if (!cover) return c.json({ error: "not_found" }, 404);
    return c.json({ cover }, 200, { "cache-control": "private, max-age=3600" });
  });

  app.get("/:id", async (c) => {
    const loaded = await service.read(c.req.param("id"));
    if (!loaded) return c.json({ error: "not_found" }, 404);
    return new Response(new Uint8Array(loaded.bytes), {
      headers: fileResponseHeaders({
        mime: loaded.file.mime,
        name: loaded.file.name,
        cache: "private, max-age=3600",
      }),
    });
  });

  return app;
}
