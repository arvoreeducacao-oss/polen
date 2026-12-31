import { Hono, type Context } from "hono";
import type { Sql } from "@polen/service";
import {
  AddCompanyConnectorBody,
  CompanySkillPackageSettings,
  CreateSkillPublishKeyBody,
  PublishCompanySkillBody,
  PutCompanyPoliciesBody,
  UpdateCompanyConnectorBody,
  UpdateCompanyConnectorSettingsBody,
  UpdateCompanySkillBody,
  type CompanyAudience,
} from "@polen/shared";
import { recordEvent } from "./audit.ts";
import { auditSource, type OrgEnv } from "./auth.ts";
import { OrgFailure } from "./directory.ts";
import { body, idParam } from "./http.ts";
import {
  PolicyConflict,
  addConnectorAddress,
  changedPolicyAreas,
  connectorsView,
  getSkill,
  listSkills,
  policiesView,
  publishSkill,
  publishSkillPackage,
  putPolicies,
  removeConnectorAddress,
  removeSkill,
  replaceSkillPackage,
  updateConnector,
  updateConnectorSettings,
  updateSkill,
} from "./policies.ts";
import { decideRequest, openRequests } from "./connector-requests.ts";
import { readCompanySkillPackage } from "./skill-files.ts";
import { createSkillPublishKey, listSkillPublishKeys, revokeSkillPublishKey } from "./skill-publish.ts";

async function assertHandMade(sql: Sql, id: string): Promise<void> {
  if ((await getSkill(sql, id)).managed) throw new OrgFailure("skill_managed", 409);
}

export function describeAudience(audience: CompanyAudience): string {
  if (audience.everyone) return "everyone";
  return audience.groupIds.length === 0 ? "nobody" : `${audience.groupIds.length} groups`;
}

const connectorIdPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;

async function packageForm(c: Context): Promise<{ bytes: Uint8Array; fileName: string; settings: string | null }> {
  const form = await c.req.formData().catch(() => null);
  const upload = form?.get("package");
  if (!form || !(upload instanceof File)) throw new OrgFailure("invalid", 400);
  const settings = form.get("settings");
  const fileName = upload.name.replace(/\.zip$/i, "") || "skill";
  return {
    bytes: new Uint8Array(await upload.arrayBuffer()),
    fileName,
    settings: typeof settings === "string" ? settings : null,
  };
}

function packageSettings(raw: string | null): CompanySkillPackageSettings {
  let json: unknown;
  try {
    json = raw === null ? undefined : JSON.parse(raw);
  } catch {
    throw new OrgFailure("invalid", 400);
  }
  const parsed = CompanySkillPackageSettings.safeParse(json);
  if (!parsed.success) throw new OrgFailure("invalid", 400);
  return parsed.data;
}

export function policyRoutes(sql: Sql): Hono<OrgEnv> {
  const app = new Hono<OrgEnv>();

  app.get("/policies", async (c) => c.json(await policiesView(sql)));

  app.put("/policies", async (c) => {
    const input = await body(c, PutCompanyPoliciesBody);
    try {
      const { before, after } = await putPolicies(sql, input.version, input.policies);
      await recordEvent(sql, auditSource(c.get("caller")), {
        action: "policies_changed",
        object: { kind: "policies", id: after.version, label: "policies" },
        detail: { areas: changedPolicyAreas(before, after.policies) },
      });
      return c.json(after);
    } catch (error) {
      if (error instanceof PolicyConflict) return c.json({ error: "conflict", current: error.current }, 409);
      throw error;
    }
  });

  app.get("/connectors", async (c) => c.json(await connectorsView(sql)));

  app.put("/connectors/settings", async (c) => {
    const change = await body(c, UpdateCompanyConnectorSettingsBody);
    const view = await updateConnectorSettings(sql, change);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "connectors_changed",
      object: { kind: "connector_settings", id: null, label: "settings" },
      detail: { custom: view.custom, ownSkills: view.ownSkills },
    });
    return c.json(view);
  });

  app.post("/connectors", async (c) => {
    const input = await body(c, AddCompanyConnectorBody);
    const { connector, added } = await addConnectorAddress(sql, input, c.get("caller").personId);
    if (added) {
      await recordEvent(sql, auditSource(c.get("caller")), {
        action: "connectors_changed",
        object: { kind: "connector", id: connector.id, label: connector.name },
        detail: {
          added: connector.url ?? "",
          audience: describeAudience(connector.audience),
          writes: connector.writes,
        },
      });
    }
    return c.json(connector, added ? 201 : 200);
  });

  app.get("/connector-requests", async (c) => c.json({ requests: await openRequests(sql) }));

  app.post("/connector-requests/:id/approve", async (c) => {
    const caller = c.get("caller");
    const request = await decideRequest(sql, idParam(c), "approved", caller.personId);
    const { connector } = await addConnectorAddress(sql, { name: request.name, url: request.url }, caller.personId);
    await recordEvent(sql, auditSource(caller), {
      action: "connectors_changed",
      object: { kind: "connector", id: connector.id, label: connector.name },
      detail: {
        added: connector.url ?? request.url,
        requestedBy: request.person.name ?? request.person.email,
        audience: describeAudience(connector.audience),
        writes: connector.writes,
      },
    });
    return c.json(connector);
  });

  app.post("/connector-requests/:id/decline", async (c) => {
    const caller = c.get("caller");
    const request = await decideRequest(sql, idParam(c), "declined", caller.personId);
    await recordEvent(sql, auditSource(caller), {
      action: "connectors_changed",
      object: { kind: "connector_request", id: request.id, label: request.name },
      detail: { declined: request.url, requestedBy: request.person.name ?? request.person.email },
    });
    return c.json({ ok: true });
  });

  app.delete("/connectors/:id", async (c) => {
    const id = c.req.param("id");
    if (!connectorIdPattern.test(id)) throw new OrgFailure("not_found", 404);
    const connector = await removeConnectorAddress(sql, id);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "connectors_changed",
      object: { kind: "connector", id: connector.id, label: connector.name },
      detail: { removed: connector.url ?? "" },
    });
    return c.json(connector);
  });

  app.patch("/connectors/:id", async (c) => {
    const id = c.req.param("id");
    if (!connectorIdPattern.test(id)) throw new OrgFailure("not_found", 404);
    const change = await body(c, UpdateCompanyConnectorBody);
    const connector = await updateConnector(sql, id, change);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "connectors_changed",
      object: { kind: "connector", id: connector.id, label: connector.name },
      detail: { audience: describeAudience(connector.audience), writes: connector.writes },
    });
    return c.json(connector);
  });

  app.get("/skills", async (c) => c.json({ skills: await listSkills(sql) }));

  app.post("/skills", async (c) => {
    const input = await body(c, PublishCompanySkillBody);
    const skill = await publishSkill(sql, input, c.get("caller").personId);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "skill_published",
      object: { kind: "skill", id: skill.id, label: skill.name },
      detail: { mode: skill.mode, audience: describeAudience(skill.audience) },
    });
    return c.json(skill, 201);
  });

  app.patch("/skills/:id", async (c) => {
    const change = await body(c, UpdateCompanySkillBody);
    await assertHandMade(sql, idParam(c));
    const skill = await updateSkill(sql, idParam(c), change);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "skill_changed",
      object: { kind: "skill", id: skill.id, label: skill.name },
      detail: {
        fields: Object.keys(change).sort().join(",") || "none",
        mode: skill.mode,
        audience: describeAudience(skill.audience),
      },
    });
    return c.json(skill);
  });

  app.post("/skill-packages", async (c) => {
    const form = await packageForm(c);
    const settings = packageSettings(form.settings);
    const skill = await publishSkillPackage(
      sql,
      { package: readCompanySkillPackage(form.bytes, form.fileName), settings },
      c.get("caller").personId,
    );
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "skill_published",
      object: { kind: "skill", id: skill.id, label: skill.name },
      detail: { mode: skill.mode, audience: describeAudience(skill.audience), files: skill.files.length },
    });
    return c.json(skill, 201);
  });

  app.put("/skill-packages/:id", async (c) => {
    const id = idParam(c);
    await assertHandMade(sql, id);
    const form = await packageForm(c);
    const skill = await replaceSkillPackage(sql, id, readCompanySkillPackage(form.bytes, form.fileName));
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "skill_changed",
      object: { kind: "skill", id: skill.id, label: skill.name },
      detail: {
        fields: "package",
        mode: skill.mode,
        audience: describeAudience(skill.audience),
        files: skill.files.length,
      },
    });
    return c.json(skill);
  });

  app.delete("/skills/:id", async (c) => {
    const skill = await removeSkill(sql, idParam(c));
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "skill_removed",
      object: { kind: "skill", id: skill.id, label: skill.name },
    });
    return c.body(null, 204);
  });

  app.get("/skill-publish-keys", async (c) => c.json({ keys: await listSkillPublishKeys(sql) }));

  app.post("/skill-publish-keys", async (c) => {
    const input = await body(c, CreateSkillPublishKeyBody);
    const key = await createSkillPublishKey(sql, { name: input.name, createdBy: c.get("caller").personId });
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "skill_key_created",
      object: { kind: "skill_key", id: key.id, label: key.name },
    });
    return c.json(key, 201);
  });

  app.delete("/skill-publish-keys/:id", async (c) => {
    const key = await revokeSkillPublishKey(sql, idParam(c), new Date());
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "skill_key_revoked",
      object: { kind: "skill_key", id: key.id, label: key.name },
    });
    return c.json(key);
  });

  return app;
}
