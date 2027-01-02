import { createHash } from "node:crypto";
import { Hono } from "hono";
import { deckFrameDocument, deckFrameHeaders, deckFrameRuntime } from "@polen/shared/deck-frame";

const deckFrameHtml = deckFrameDocument();
const headers = deckFrameHeaders(createHash("sha256").update(deckFrameRuntime).digest("base64"));

export function deckFramePage(): Response {
  return new Response(deckFrameHtml, { headers });
}

export function deckFrameRoutes(): Hono {
  const app = new Hono();
  app.get("/", () => deckFramePage());
  return app;
}
