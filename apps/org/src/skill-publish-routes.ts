import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Sql } from "@polen/service";
import { PublishedSkillSettings, maxCompanySkillPackageRequestBytes, skillPublishKeyPattern } from "@polen/shared";
import { recordEvent, type AuditSource } from "./audit.ts";
import { OrgFailure } from "./directory.ts";
import { readCompanySkillPackage } from "./skill-files.ts";
import {
  authenticateSkillPublishKey,
  listManagedSkills,
  publishManagedSkill,
  removeManagedSkill,
  type AuthenticatedSkillKey,
} from "./skill-publish.ts";

export type SkillPublishDeps = { sql: Sql; now?: () => number };

type PublishEnv = { Variables: { key: AuthenticatedSkillKey } };

const skillName = /^[a-z0-9][a-z0-9-]{0,63}$/;

function bearerToken(c: Context): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
  return match?.[1] && skillPublishKeyPattern.test(match[1]) ? match[1] : null;
}

function keySource(key: AuthenticatedSkillKey): AuditSource {
  return { actorId: key.createdBy, deviceId: `skill_key:${key.prefix}`, from: { kind: "automatic", name: key.name } };
}

function nameParam(c: Context): string {
  const name = c.req.param("name") ?? "";
  if (!skillName.test(name)) throw new OrgFailure("invalid", 400);
  return name;
}

function settingsOf(raw: File | string | null): PublishedSkillSettings {
  let json: unknown = {};
  if (typeof raw === "string") {
    try {
      json = JSON.parse(raw);
    } catch {
      throw new OrgFailure("invalid", 400);
    }
  }
  const parsed = PublishedSkillSettings.safeParse(json);
  if (!parsed.success) throw new OrgFailure("invalid", 400);
  return parsed.data;
}

export function skillPublishRoutes(deps: SkillPublishDeps): Hono<PublishEnv> {
  const { sql } = deps;
  const now = deps.now ?? Date.now;
  const app = new Hono<PublishEnv>();

  app.use(
    "*",
    bodyLimit({
      maxSize: maxCompanySkillPackageRequestBytes,
      onError: (c) => c.json({ error: "package_too_large" }, 413),
    }),
  );
  app.use("*", async (c, next) => {
    const token = bearerToken(c);
    const key = token ? await authenticateSkillPublishKey(sql, token, new Date(now())) : null;
    if (!key) return c.json({ error: "signed_out" }, 401);
    c.set("key", key);
    await next();
  });

  app.get("/skills", async (c) => c.json({ skills: await listManagedSkills(sql) }));

  app.put("/skills/:name", async (c) => {
    const name = nameParam(c);
    const form = await c.req.formData().catch(() => null);
    const upload = form?.get("package");
    if (!form || !(upload instanceof File)) throw new OrgFailure("invalid", 400);
    const settings = settingsOf(form.get("settings"));
    const skillPackage = readCompanySkillPackage(new Uint8Array(await upload.arrayBuffer()), name);
    const key = c.get("key");
    const published = await publishManagedSkill(
      sql,
      { name, mode: settings.mode, package: skillPackage },
      key.createdBy,
    );
    if (published.changed) {
      await recordEvent(sql, keySource(key), {
        action: published.created ? "skill_published" : "skill_changed",
        object: { kind: "skill", id: published.id, label: name },
        detail: { files: skillPackage.files.size, key: key.name },
      });
    }
    return c.json(
      { name: published.name, version: published.version, changed: published.changed },
      published.created ? 201 : 200,
    );
  });

  app.delete("/skills/:name", async (c) => {
    const removed = await removeManagedSkill(sql, nameParam(c));
    if (!removed) throw new OrgFailure("not_found", 404);
    const key = c.get("key");
    await recordEvent(sql, keySource(key), {
      action: "skill_removed",
      object: { kind: "skill", id: removed.id, label: removed.name },
      detail: { key: key.name },
    });
    return c.body(null, 204);
  });

  return app;
}
