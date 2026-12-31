import { Hono, type Context } from "hono";
import { SlackRequestId, SlackTurnStart } from "@polen/shared";
import { parseJson } from "../../http/validation.ts";
import { SlackTurnError, type SlackService } from "./service.ts";

function failure(c: Context, error: unknown) {
  if (error instanceof SlackTurnError) return c.json({ error: error.code }, error.status);
  throw error;
}

export function slackRoutes(service: SlackService): Hono {
  const app = new Hono();

  app.post("/turns", async (c) => {
    const body = await parseJson(c, SlackTurnStart);
    try {
      const { status, created } = await service.start(body);
      return c.json(status, created ? 201 : 200);
    } catch (error) {
      return failure(c, error);
    }
  });

  app.get("/turns/:requestId", async (c) => {
    const requestId = SlackRequestId.safeParse(c.req.param("requestId"));
    if (!requestId.success) return c.json({ error: "not_found" }, 404);
    try {
      return c.json(await service.status(requestId.data));
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/turns/:requestId/stop", async (c) => {
    const requestId = SlackRequestId.safeParse(c.req.param("requestId"));
    if (!requestId.success) return c.json({ error: "not_found" }, 404);
    try {
      return c.json(await service.stop(requestId.data));
    } catch (error) {
      return failure(c, error);
    }
  });

  return app;
}
