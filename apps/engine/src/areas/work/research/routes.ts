import { Hono } from "hono";
import type { ResearchRepository } from "./repository.ts";

export function researchRoutes(research: ResearchRepository): Hono {
  const app = new Hono();

  app.get("/conversations/:conversationId", async (c) => {
    const rows = await research.list(c.req.param("conversationId"));
    return c.json({ runs: await Promise.all(rows.map((row) => research.toPublic(row))) });
  });

  app.post("/conversations/:conversationId/wrap-up", async (c) => {
    const run = await research.requestWrapUp(c.req.param("conversationId"));
    if (!run) return c.json({ error: "not_found" }, 404);
    return c.json({ run: await research.toPublic(run) });
  });

  return app;
}
