import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { BoardPictureRequest } from "./board-picture.ts";
import {
  InspectRequest,
  maxRenderHtmlChars,
  maxRenderPngBytes,
  RenderFailure,
  RenderRequest,
  type ScreenRenderer,
} from "./screen-render.ts";

const ThumbRequest = z.object({ png: z.string().regex(/^[A-Za-z0-9+/]+=*$/) }).strict();

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

export function renderServerApp(renderer: ScreenRenderer): Hono {
  const app = new Hono();
  const tooLarge = bodyLimit({
    maxSize: Math.max(maxRenderHtmlChars * 4, Math.ceil((maxRenderPngBytes * 4) / 3)) + 1_024,
    onError: (c) => c.json({ error: "too_large" }, 413),
  });

  app.get("/health", (c) => c.json({ ok: true }));

  app.post("/render", tooLarge, async (c) => {
    const request = RenderRequest.safeParse(await c.req.json().catch(() => null));
    if (!request.success) return c.json({ error: "invalid" }, 400);
    try {
      const done = await renderer.render(request.data);
      const pictures = Object.fromEntries(
        Object.entries(done.pictures ?? {}).map(([width, bytes]) => [width, base64(bytes)]),
      );
      const { fontsMissing, fontsLocal = [] } = done;
      return c.json({ png: base64(done.png), thumb: base64(done.thumb), fontsMissing, fontsLocal, pictures });
    } catch (error) {
      return c.json({ error: error instanceof RenderFailure ? error.message : "render failed" }, 502);
    }
  });

  app.post("/thumbnail", tooLarge, async (c) => {
    const request = ThumbRequest.safeParse(await c.req.json().catch(() => null));
    if (!request.success) return c.json({ error: "invalid" }, 400);
    const png = new Uint8Array(Buffer.from(request.data.png, "base64"));
    if (png.byteLength > maxRenderPngBytes) return c.json({ error: "too_large" }, 413);
    try {
      return c.json({ thumb: base64(await renderer.thumbnail(png)) });
    } catch (error) {
      return c.json({ error: error instanceof RenderFailure ? error.message : "thumbnail failed" }, 502);
    }
  });

  app.post("/inspect", tooLarge, async (c) => {
    const request = InspectRequest.safeParse(await c.req.json().catch(() => null));
    if (!request.success) return c.json({ error: "invalid" }, 400);
    try {
      return c.json(await renderer.inspect(request.data));
    } catch (error) {
      return c.json({ error: error instanceof RenderFailure ? error.message : "inspect failed" }, 502);
    }
  });

  app.post("/board", tooLarge, async (c) => {
    const request = BoardPictureRequest.safeParse(await c.req.json().catch(() => null));
    if (!request.success || !renderer.board) return c.json({ error: "invalid" }, 400);
    try {
      return c.json({ png: base64(await renderer.board(request.data)) });
    } catch (error) {
      return c.json({ error: error instanceof RenderFailure ? error.message : "board picture failed" }, 502);
    }
  });

  app.all("*", (c) => c.json({ error: "not_found" }, 404));
  return app;
}
