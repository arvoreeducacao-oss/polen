import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  CreateSkillBody,
  ImportSkillFolderBody,
  ImportSkillUrlBody,
  UpdateSkillBody,
  type ImportSkillsResult,
  type SkillSource,
} from "@polen/shared";
import type { EngineMode } from "../../../config.ts";
import { parseJson } from "../../../http/validation.ts";
import { claudeSkillsFolder, ImportError, listLocalSkills, readFolder, readUrl, readZip } from "./importers.ts";
import {
  findSkills,
  maxArchiveBytes,
  skillFileName,
  skillTemplate,
  type SkillFiles,
} from "@polen/shared/skill-package";
import type { CompanySkills } from "./company.ts";
import { SkillError, type SkillStore } from "./store.ts";

const TurnOnBody = z.object({ on: z.boolean() }).strict();
const ownSkillPaths = new Set(["/", "/import/zip", "/import/folder", "/import/url"]);

async function importFiles(
  store: SkillStore,
  files: SkillFiles,
  fallbackName: string,
  source: SkillSource,
  sourceRef: string | null,
): Promise<ImportSkillsResult> {
  const found = findSkills(files, fallbackName);
  const result: ImportSkillsResult = { skills: [], skipped: [] };
  if (found.length === 0) result.skipped.push({ path: ".", problem: "no_skill" });
  for (const item of found) {
    if ("problem" in item.result) {
      result.skipped.push({ path: item.root, problem: item.result.problem });
      continue;
    }
    const row = await store.save(item.result, source, sourceRef);
    result.skills.push(await store.toPublic(row));
  }
  return result;
}

function failure(c: Context, error: unknown) {
  if (error instanceof ImportError || error instanceof SkillError) return c.json({ error: error.code }, 400);
  throw error;
}

export function skillRoutes(options: { store: SkillStore; mode: EngineMode; company?: CompanySkills }): Hono {
  const { store, mode } = options;
  const app = new Hono();

  app.use("*", async (c, next) => {
    const path = c.req.path.replace(/^.*?\/skills(?=\/|$)/, "") || "/";
    if (c.req.method === "POST" && ownSkillPaths.has(path) && options.company) {
      if (!(await options.company.view()).ownSkills) return c.json({ error: "company_blocked" }, 403);
    }
    return next();
  });

  app.get("/company", async (c) => {
    const view = options.company ? await options.company.view() : null;
    return c.json({
      companyName: view?.companyName ?? null,
      ownSkills: view?.ownSkills ?? true,
      skills: [...(view?.always ?? []).map((skill) => ({ ...skill, on: true })), ...(view?.optional ?? [])],
    });
  });

  app.put("/company/:id", async (c) => {
    const body = await parseJson(c, TurnOnBody);
    if (!options.company || !(await options.company.setOn(c.req.param("id"), body.on))) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.body(null, 204);
  });

  app.get("/", async (c) => {
    const rows = await store.list();
    return c.json({
      skills: await Promise.all(rows.map((row) => store.toPublic(row))),
      canReadFolders: mode === "local",
    });
  });

  app.get("/local", async (c) => {
    if (mode !== "local") return c.json({ skills: [] });
    const rows = await store.list();
    const local = await listLocalSkills();
    return c.json({
      skills: local.map((item) => ({ ...item, imported: rows.some((row) => row.name === item.name.toLowerCase()) })),
    });
  });

  app.post("/", async (c) => {
    const body = await parseJson(c, CreateSkillBody);
    if (await store.byName(body.name)) return c.json({ error: "name_taken" }, 409);
    const content = skillTemplate(body.name, body.description);
    const row = await store.save(
      {
        name: body.name,
        description: body.description,
        files: new Map([[skillFileName, new TextEncoder().encode(content)]]),
      },
      "created",
      null,
    );
    return c.json({ skill: await store.toDetail(row) }, 201);
  });

  app.post("/import/zip", async (c) => {
    const length = Number(c.req.header("content-length") ?? "0");
    if (length > maxArchiveBytes + 64 * 1024) return c.json({ error: "too_large" }, 413);
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") return c.json({ error: "missing_file" }, 400);
    try {
      const files = readZip(new Uint8Array(await file.arrayBuffer()));
      return c.json(
        await importFiles(store, files, file.name.replace(/\.(zip|skill)$/i, ""), "zip", file.name.slice(0, 200)),
      );
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/import/folder", async (c) => {
    if (mode !== "local") return c.json({ error: "folders_unavailable" }, 400);
    const body = await parseJson(c, ImportSkillFolderBody);
    try {
      const files = await readFolder(body.path);
      const source: SkillSource = body.path.startsWith(claudeSkillsFolder()) ? "claude" : "folder";
      const name = body.path.split(/[\\/]/).filter(Boolean).pop() ?? "skill";
      return c.json(await importFiles(store, files, name, source, body.path));
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/import/url", async (c) => {
    const body = await parseJson(c, ImportSkillUrlBody);
    try {
      const { files, name } = await readUrl(body.url, mode);
      return c.json(await importFiles(store, files, name, "url", body.url));
    } catch (error) {
      return failure(c, error);
    }
  });

  app.get("/:id", async (c) => {
    const row = await store.get(c.req.param("id"));
    if (!row) return c.json({ error: "not_found" }, 404);
    return c.json({ skill: await store.toDetail(row) });
  });

  app.patch("/:id", async (c) => {
    const row = await store.get(c.req.param("id"));
    if (!row) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, UpdateSkillBody);
    try {
      let current = row;
      if (body.content !== undefined) current = await store.writeContent(current, body.content);
      if (body.enabled !== undefined) await store.setEnabled(current.id, body.enabled);
      const updated = (await store.get(current.id)) ?? current;
      return c.json({ skill: await store.toDetail(updated) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.delete("/:id", async (c) => {
    await store.remove(c.req.param("id"));
    return c.json({ ok: true });
  });

  return app;
}
