import { Hono, type Context } from "hono";
import { z } from "zod";
import { CreateTaskBody, TaskTimeZoneBody, UpdateTaskBody } from "@polen/shared";
import { parseJson } from "../../http/validation.ts";
import { TaskError, type TaskService } from "./service.ts";

const LimitQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(50) });

function failure(c: Context, error: unknown) {
  if (error instanceof TaskError) return c.json({ error: error.code }, error.status);
  throw error;
}

export function taskRoutes(service: TaskService): Hono {
  const app = new Hono();

  app.get("/", async (c) => c.json({ tasks: await service.list() }));

  app.post("/", async (c) => {
    const body = await parseJson(c, CreateTaskBody);
    try {
      return c.json({ task: await service.create(body) }, 201);
    } catch (error) {
      return failure(c, error);
    }
  });

  app.get("/time-zone", async (c) => c.json(await service.person()));

  app.put("/time-zone", async (c) => {
    const body = await parseJson(c, TaskTimeZoneBody);
    return c.json(await service.setPerson(body));
  });

  app.get("/conversations", async (c) => {
    const query = LimitQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_query" }, 400);
    return c.json({ conversations: await service.scheduledConversations(query.data.limit) });
  });

  app.get("/:id", async (c) => {
    try {
      return c.json({ task: await service.get(c.req.param("id")) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.patch("/:id", async (c) => {
    const body = await parseJson(c, UpdateTaskBody);
    try {
      return c.json({ task: await service.update(c.req.param("id"), body) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.delete("/:id", async (c) => {
    try {
      await service.remove(c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.get("/:id/runs", async (c) => {
    const query = LimitQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_query" }, 400);
    try {
      return c.json({ runs: await service.runs(c.req.param("id"), query.data.limit) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/:id/run", async (c) => {
    try {
      return c.json({ run: await service.runNow(c.req.param("id")) }, 202);
    } catch (error) {
      return failure(c, error);
    }
  });

  return app;
}
