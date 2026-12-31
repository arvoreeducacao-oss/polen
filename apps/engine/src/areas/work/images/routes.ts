import { Hono } from "hono";
import { CreateImageBody, type ImageErrorCode } from "@polen/shared";
import { parseJson } from "../../../http/validation.ts";
import { ImageGenerationError } from "./providers.ts";
import type { ImageService } from "./service.ts";

export function imageRoutes(images: ImageService): Hono {
  const app = new Hono();

  app.get("/connections", async (c) => c.json({ connections: await images.available() }));

  app.post("/", async (c) => {
    const body = await parseJson(c, CreateImageBody);
    try {
      const result = await images.createInChat(body);
      return c.json(result, 201);
    } catch (error) {
      const code: ImageErrorCode = error instanceof ImageGenerationError ? error.code : "unknown";
      return c.json({ error: code }, code === "unknown" ? 502 : 400);
    }
  });

  return app;
}
