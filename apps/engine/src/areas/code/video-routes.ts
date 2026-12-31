import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { VideoRenderBody, type VideoRenderAnswer } from "@polen/shared";
import { streamPart, wholeFile } from "../../http/byte-range.ts";
import { contentDisposition, fileSecurityPolicy } from "../../http/file-headers.ts";
import { parseJson } from "../../http/validation.ts";
import { mimeForFile } from "./scratch.ts";
import type { VideoRenders } from "./video-renders.ts";

const maxBodyBytes = 16 * 1024 * 1024;

export function videoRoutes(renders: VideoRenders | null): Hono {
  const app = new Hono();

  app.use("/renders", bodyLimit({ maxSize: maxBodyBytes, onError: (c) => c.json({ error: "too_large" }, 413) }));

  app.post("/renders", async (c) => {
    if (!renders) return c.json({ error: "cloud_only" }, 409);
    const render = renders.start(await parseJson(c, VideoRenderBody));
    return render ? c.json({ render } satisfies VideoRenderAnswer, 201) : c.json({ error: "busy" }, 429);
  });

  app.get("/renders/:id", (c) => {
    const render = renders?.get(c.req.param("id"));
    return render ? c.json({ render } satisfies VideoRenderAnswer) : c.json({ error: "not_found" }, 404);
  });

  app.delete("/renders/:id", (c) =>
    renders?.cancel(c.req.param("id")) ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404),
  );

  app.get("/renders/:id/file", (c) => {
    const file = renders?.finished(c.req.param("id"));
    if (!file) return c.json({ error: "not_found" }, 404);
    return new Response(streamPart(file.read, wholeFile(file.size)), {
      headers: {
        "content-type": mimeForFile(file.name),
        "content-length": String(file.size),
        "content-disposition": contentDisposition("attachment", file.name),
        "x-content-type-options": "nosniff",
        "content-security-policy": fileSecurityPolicy,
        "cache-control": "no-store",
      },
    });
  });

  return app;
}
