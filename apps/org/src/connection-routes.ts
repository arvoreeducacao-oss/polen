import { Hono } from "hono";
import type { Sql } from "@polen/service";
import {
  CheckCompanyKeyBody,
  CreateCompanyConnectionBody,
  ReplaceCompanyKeyBody,
  UpdateCompanyConnectionBody,
  type CompanyConnection,
} from "@polen/shared";
import { recordEvent } from "./audit.ts";
import { auditSource, type OrgEnv } from "./auth.ts";
import {
  connectionKey,
  createConnection,
  getConnection,
  listConnections,
  removeConnection,
  replaceKey,
  updateConnection,
  updateModels,
} from "./connections.ts";
import { body, idParam } from "./http.ts";
import { checkKey, type KeyCheckDeps } from "./upstream.ts";

export type ConnectionDeps = { sql: Sql; secretKey: Buffer; upstream: KeyCheckDeps };

function label(connection: CompanyConnection): { kind: string; id: string; label: string } {
  return { kind: "connection", id: connection.id, label: connection.label };
}

export function connectionRoutes(deps: ConnectionDeps): Hono<OrgEnv> {
  const { sql } = deps;
  const app = new Hono<OrgEnv>();

  app.get("/", async (c) => {
    const people = await sql.query<{ count: string }>(
      "SELECT count(*) AS count FROM org_people WHERE active AND NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = org_people.id)",
    );
    return c.json({ connections: await listConnections(sql), people: Number(people.rows[0]?.count ?? 0) });
  });

  app.post("/check", async (c) => {
    const input = await body(c, CheckCompanyKeyBody);
    return c.json(await checkKey(deps.upstream, input.provider, input.baseUrl ?? null, input.key));
  });

  app.post("/", async (c) => {
    const input = await body(c, CreateCompanyConnectionBody);
    const checked = await checkKey(deps.upstream, input.provider, input.baseUrl ?? null, input.key);
    if (!checked.ok) return c.json({ error: "invalid", reason: checked.reason }, 400);
    const connection = await createConnection(sql, deps.secretKey, {
      ...input,
      models: checked.models,
      addedBy: c.get("caller").personId,
    });
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "connection_added",
      object: label(connection),
      detail: { provider: connection.provider, models: connection.models.length },
    });
    return c.json(connection, 201);
  });

  app.patch("/:id", async (c) => {
    const change = await body(c, UpdateCompanyConnectionBody);
    const connection = await updateConnection(sql, idParam(c), change);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "connection_changed",
      object: label(connection),
      detail: {
        audience: connection.audience.everyone ? "everyone" : `${connection.audience.groupIds.length} groups`,
      },
    });
    return c.json(connection);
  });

  app.put("/:id/key", async (c) => {
    const { key } = await body(c, ReplaceCompanyKeyBody);
    const current = await getConnection(sql, idParam(c));
    const checked = await checkKey(deps.upstream, current.provider, current.baseUrl, key);
    if (!checked.ok) return c.json({ error: "invalid", reason: checked.reason }, 400);
    const connection = await replaceKey(sql, deps.secretKey, current.id, key, checked.models);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "connection_key_replaced",
      object: label(connection),
      detail: { provider: connection.provider },
    });
    return c.json(connection);
  });

  app.post("/:id/models", async (c) => {
    const current = await getConnection(sql, idParam(c));
    const key = await connectionKey(sql, deps.secretKey, current.id);
    const checked = await checkKey(deps.upstream, current.provider, current.baseUrl, key);
    if (!checked.ok) return c.json({ error: "invalid", reason: checked.reason }, 400);
    return c.json(await updateModels(sql, current.id, checked.models));
  });

  app.delete("/:id", async (c) => {
    const connection = await removeConnection(sql, idParam(c));
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "connection_removed",
      object: label(connection),
      detail: { provider: connection.provider },
    });
    return c.body(null, 204);
  });

  return app;
}
