import { Hono, type Context } from "hono";
import {
  AddManagedCompanyConnectorBody,
  ManagedConnectorToolName,
  PutManagedConnectorToolReviewBody,
  PutManagedConnectorToolRuleBody,
  UpdateManagedCompanyConnectorBody,
  type ManagedCompanyConnector,
  type ManagedConnectorPendingTools,
} from "@polen/shared";
import { recordEvent, type AuditFact } from "./audit.ts";
import { auditSource, type OrgEnv } from "./auth.ts";
import { OrgFailure } from "./directory.ts";
import { body } from "./http.ts";
import {
  addHttpApiConnector,
  addManagedConnector,
  getManagedConnector,
  listManagedConnectors,
  removeManagedConnector,
  reviewManagedConnectorTool,
  setManagedConnectorToolRule,
  updateManagedConnector,
} from "./managed-connectors.ts";
import { refreshManagedTools, type ManagedCallDeps } from "./managed-connector-calls.ts";
import { describeAudience } from "./policy-routes.ts";

const managedIdPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function managedId(c: Context): string {
  const id = c.req.param("id") ?? "";
  if (!managedIdPattern.test(id)) throw new OrgFailure("not_found", 404);
  return id;
}

function toolParam(c: Context): string {
  const parsed = ManagedConnectorToolName.safeParse(c.req.param("tool"));
  if (!parsed.success) throw new OrgFailure("not_found", 404);
  return parsed.data;
}

function managedFact(connector: ManagedCompanyConnector, detail: AuditFact["detail"]): AuditFact {
  return {
    action: "connectors_changed",
    object: { kind: "managed_connector", id: connector.id, label: connector.name },
    ...(detail ? { detail } : {}),
  };
}

export function managedConnectorRoutes(deps: ManagedCallDeps): Hono<OrgEnv> {
  const { sql, secretKey } = deps;
  const app = new Hono<OrgEnv>();

  app.get("/", async (c) => c.json({ connectors: await listManagedConnectors(sql) }));

  app.post("/", async (c) => {
    const input = await body(c, AddManagedCompanyConnectorBody);
    const caller = c.get("caller");
    if (input.source === "http_api") {
      const created = await addHttpApiConnector(sql, secretKey, deps.lookup, input, caller.personId);
      await recordEvent(
        sql,
        auditSource(caller),
        managedFact(created, {
          added: created.url ?? created.id,
          kind: "http_api",
          agents: (created.agentIds ?? []).length,
          operations: created.httpApi?.operations.length ?? 0,
          auth: created.httpApi?.auth.kind ?? "none",
        }),
      );
      return c.json(created, 201);
    }
    const connector = await addManagedConnector(sql, secretKey, input, caller.personId);
    await recordEvent(
      sql,
      auditSource(caller),
      managedFact(connector, {
        added: connector.url ?? connector.id,
        identity: connector.identity,
        audience: describeAudience(connector.audience),
        ...((connector.agentIds ?? []).length > 0 ? { agents: (connector.agentIds ?? []).length } : {}),
        sharedSecret: connector.hasSecret,
        ...(connector.oauthClientId ? { oauthClient: true } : {}),
        ...(input.oauthClient && "sameAs" in input.oauthClient ? { oauthClientFrom: input.oauthClient.sameAs } : {}),
      }),
    );
    return c.json(connector, 201);
  });

  app.patch("/:id", async (c) => {
    const id = managedId(c);
    const change = await body(c, UpdateManagedCompanyConnectorBody);
    const connector = await updateManagedConnector(sql, secretKey, id, change);
    const secret = change.secret === undefined ? "kept" : change.secret === null ? "cleared" : "replaced";
    const oauthClient =
      change.oauthClient === undefined
        ? "kept"
        : change.oauthClient === null
          ? "cleared"
          : "sameAs" in change.oauthClient
            ? `copied from ${change.oauthClient.sameAs}`
            : "replaced";
    await recordEvent(
      sql,
      auditSource(c.get("caller")),
      managedFact(connector, {
        fields: Object.keys(change).sort().join(",") || "none",
        identity: connector.identity,
        audience: describeAudience(connector.audience),
        ...((connector.agentIds ?? []).length > 0 ? { agents: (connector.agentIds ?? []).length } : {}),
        secret,
        oauthClient,
      }),
    );
    return c.json(connector);
  });

  app.delete("/:id", async (c) => {
    const connector = await removeManagedConnector(sql, managedId(c));
    await recordEvent(
      sql,
      auditSource(c.get("caller")),
      managedFact(connector, { removed: connector.url ?? connector.id }),
    );
    return c.body(null, 204);
  });

  app.post("/:id/tools/refresh", async (c) => {
    const caller = c.get("caller");
    const connector = await refreshManagedTools(deps, managedId(c), caller);
    await recordEvent(sql, auditSource(caller), managedFact(connector, { tools: connector.tools?.length ?? 0 }));
    return c.json(connector);
  });

  app.get("/:id/tools/pending", async (c) => {
    const connector = await getManagedConnector(sql, managedId(c));
    return c.json({ tools: connector.pendingTools ?? [] } satisfies ManagedConnectorPendingTools);
  });

  app.put("/:id/tools/:tool/review", async (c) => {
    const id = managedId(c);
    const tool = toolParam(c);
    const { kind } = await body(c, PutManagedConnectorToolReviewBody);
    const caller = c.get("caller");
    const { connector, from } = await reviewManagedConnectorTool(sql, id, tool, kind, caller.personId);
    if (from !== kind) {
      await recordEvent(sql, auditSource(caller), {
        action: "connector_tool_reviewed",
        object: { kind: "managed_connector", id: connector.id, label: connector.name },
        detail: { tool, kind, from },
      });
    }
    return c.json(connector);
  });

  app.put("/:id/tools/:tool", async (c) => {
    const id = managedId(c);
    const tool = toolParam(c);
    const { writes } = await body(c, PutManagedConnectorToolRuleBody);
    const before = await getManagedConnector(sql, id);
    const connector = await setManagedConnectorToolRule(sql, id, tool, writes);
    if (before.toolRules[tool] !== writes) {
      await recordEvent(sql, auditSource(c.get("caller")), managedFact(connector, { tool, writes }));
    }
    return c.json(connector);
  });

  return app;
}
