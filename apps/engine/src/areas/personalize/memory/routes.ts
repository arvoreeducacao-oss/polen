import { Hono } from "hono";
import {
  CreateMemoryBody,
  MemoryPreferencesPatch,
  ProjectMemoryBody,
  UpdateMemoryBody,
  projectIdPattern,
} from "@polen/shared";
import { parseJson } from "../../../http/validation.ts";
import type { ProjectSettingsStore } from "../projects/store.ts";
import type { MemoryStore } from "./store.ts";

export function memoryRoutes(store: MemoryStore, projects: ProjectSettingsStore): Hono {
  const app = new Hono();

  app.get("/projects/:projectId", async (c) => {
    const projectId = c.req.param("projectId");
    if (!projectIdPattern.test(projectId)) return c.json({ error: "invalid_project" }, 400);
    return c.json({ scope: (await projects.get(projectId)).memoryScope });
  });

  app.put("/projects/:projectId", async (c) => {
    const projectId = c.req.param("projectId");
    if (!projectIdPattern.test(projectId)) return c.json({ error: "invalid_project" }, 400);
    const body = await parseJson(c, ProjectMemoryBody);
    return c.json({ scope: (await projects.setMemoryScope(projectId, body.scope)).memoryScope });
  });

  app.get("/", async (c) => c.json({ memories: await store.list(), preferences: await store.preferences() }));

  app.put("/preferences", async (c) => {
    const body = await parseJson(c, MemoryPreferencesPatch);
    return c.json({ preferences: await store.savePreferences(body) });
  });

  app.post("/", async (c) => {
    const body = await parseJson(c, CreateMemoryBody);
    if (body.scope === "project" && !body.projectId) return c.json({ error: "missing_project" }, 400);
    return c.json({ memory: await store.create({ ...body, source: "manual", conversationId: null }) }, 201);
  });

  app.patch("/:id", async (c) => {
    const body = await parseJson(c, UpdateMemoryBody);
    const memory = await store.update(c.req.param("id"), body);
    if (!memory) return c.json({ error: "not_found" }, 404);
    return c.json({ memory });
  });

  app.delete("/:id", async (c) => {
    await store.remove(c.req.param("id"));
    return c.json({ ok: true });
  });

  return app;
}
