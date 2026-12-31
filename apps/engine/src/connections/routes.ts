import { Hono } from "hono";
import { z } from "zod";
import {
  CreateConnectionBody,
  PlanLoginProvider,
  SubmitPlanLoginCodeBody,
  UpdateConnectionBody,
  type Connection,
  type ModelOption,
  type NewChatModel,
} from "@polen/shared";
import { parseJson } from "../http/validation.ts";
import { PlanLoginError, type PlanLoginService } from "./plan-login.ts";
import { ConnectionError, type ConnectionService } from "./service.ts";

export function connectionRoutes(service: ConnectionService): Hono {
  const app = new Hono();

  app.get("/", async (c) => c.json({ connections: await service.list() }));

  app.post("/", async (c) => {
    const body = await parseJson(c, CreateConnectionBody);
    try {
      return c.json({ connection: await service.create(body) }, 201);
    } catch (error) {
      if (error instanceof ConnectionError) return c.json({ error: error.code }, 400);
      throw error;
    }
  });

  app.put("/order", async (c) => {
    const body = await parseJson(c, z.object({ ids: z.array(z.string()).max(50) }));
    await service.reorder(body.ids);
    return c.json({ connections: await service.list() });
  });

  app.patch("/:id", async (c) => {
    const body = await parseJson(c, UpdateConnectionBody);
    try {
      return c.json({ connection: await service.update(c.req.param("id"), body) });
    } catch (error) {
      if (error instanceof ConnectionError)
        return c.json({ error: error.code }, error.code === "not_found" ? 404 : 400);
      throw error;
    }
  });

  app.post("/:id/check", async (c) => {
    const row = await service.refresh(c.req.param("id"));
    if (!row) return c.json({ error: "not_found" }, 404);
    const connection = (await service.list()).find((item) => item.id === row.id);
    return c.json({ connection });
  });

  app.delete("/:id", async (c) => {
    await service.remove(c.req.param("id"));
    return c.json({ ok: true });
  });

  return app;
}

export function planRoutes(service: ConnectionService, logins: PlanLoginService): Hono {
  const app = new Hono();
  app.get("/detect", async (c) => c.json({ plans: await service.detectPlans() }));
  app.get("/login", (c) => c.json({ logins: logins.list() }));

  const provider = (value: string) => PlanLoginProvider.safeParse(value);

  app.post("/:provider/login", async (c) => {
    const parsed = provider(c.req.param("provider"));
    if (!parsed.success) return c.json({ error: "not_found" }, 404);
    return c.json({ login: await logins.start(parsed.data) });
  });

  app.post("/:provider/login/code", async (c) => {
    const parsed = provider(c.req.param("provider"));
    if (!parsed.success) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, SubmitPlanLoginCodeBody);
    try {
      return c.json({ login: logins.submitCode(parsed.data, body.code) });
    } catch (error) {
      if (error instanceof PlanLoginError) return c.json({ error: error.code }, 409);
      throw error;
    }
  });

  app.delete("/:provider/login", (c) => {
    const parsed = provider(c.req.param("provider"));
    if (!parsed.success) return c.json({ error: "not_found" }, 404);
    return c.json({ login: logins.cancel(parsed.data) });
  });

  return app;
}

export function modelRoutes(
  service: ConnectionService,
  newChat?: (models: ModelOption[], connections: Connection[]) => Promise<NewChatModel>,
): Hono {
  const app = new Hono();
  app.get("/", async (c) => {
    await service.clearExpiredLimits();
    const models = await service.models();
    const connections = await service.list();
    return c.json({ models, connections, ...(newChat ? { newChat: await newChat(models, connections) } : {}) });
  });
  return app;
}
