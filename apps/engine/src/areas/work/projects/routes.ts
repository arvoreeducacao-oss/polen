import { Hono } from "hono";
import { AddProjectFileBody, CreateProjectBody, UpdateProjectBody } from "@polen/shared";
import type { ConnectionService } from "../../../connections/service.ts";
import type { FileService } from "../../../files/service.ts";
import { parseJson } from "../../../http/validation.ts";
import { contextUsage, windowTokensFor } from "./context.ts";
import { estimateTokens, extractText } from "./extract.ts";
import type { ProjectRepository } from "./repository.ts";

export function projectRoutes(options: {
  projects: ProjectRepository;
  files: FileService;
  connections: ConnectionService;
}): Hono {
  const { projects, files, connections } = options;
  const app = new Hono();

  const detail = async (id: string) => {
    const project = await projects.get(id);
    if (!project) return null;
    const [projectFiles, texts, chats, windowTokens] = await Promise.all([
      projects.files(id),
      projects.fileTexts(id),
      projects.chats(id),
      windowTokensFor(project, connections),
    ]);
    return { project, files: projectFiles, chats, context: contextUsage(texts, windowTokens) };
  };

  app.get("/", async (c) => c.json({ projects: await projects.list() }));

  app.post("/", async (c) => {
    const body = await parseJson(c, CreateProjectBody);
    return c.json({ project: await projects.create(body) }, 201);
  });

  app.get("/:id", async (c) => {
    const found = await detail(c.req.param("id"));
    if (!found) return c.json({ error: "not_found" }, 404);
    return c.json(found);
  });

  app.patch("/:id", async (c) => {
    const body = await parseJson(c, UpdateProjectBody);
    const project = await projects.update(c.req.param("id"), body);
    if (!project) return c.json({ error: "not_found" }, 404);
    return c.json({ project });
  });

  app.delete("/:id", async (c) => {
    if (!(await projects.get(c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    await projects.remove(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.post("/:id/files", async (c) => {
    const body = await parseJson(c, AddProjectFileBody);
    const project = await projects.get(c.req.param("id"));
    if (!project) return c.json({ error: "not_found" }, 404);
    const loaded = await files.read(body.fileId);
    if (!loaded) return c.json({ error: "file_not_found" }, 404);
    const extracted = await extractText(loaded.file, new Uint8Array(loaded.bytes)).catch(() => null);
    await projects.addFile({
      projectId: project.id,
      fileId: loaded.file.id,
      text: extracted?.text ?? null,
      tokens: extracted ? estimateTokens(extracted.text) : 0,
      pages: extracted?.pages ?? null,
    });
    return c.json(await detail(project.id), 201);
  });

  app.delete("/:id/files/:fileId", async (c) => {
    const removed = await projects.removeFile(c.req.param("id"), c.req.param("fileId"));
    if (!removed) return c.json({ error: "not_found" }, 404);
    return c.json(await detail(c.req.param("id")));
  });

  return app;
}
