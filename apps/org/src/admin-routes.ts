import { Hono } from "hono";
import type { Sql } from "@polen/service";
import {
  CompanyAuditQuery,
  CompanyDevicesQuery,
  CompanyEventsQuery,
  CompanyGroupBody,
  CompanyGroupMembersBody,
  CompanyPeopleQuery,
  CompanyUsageQuery,
  UpdateCompanyInfoBody,
  UpdateCompanyPersonAccessBody,
  UpdateCompanyPersonBody,
  type AgentComputerChoices,
} from "@polen/shared";
import { agentAdminRoutes } from "./agent-routes.ts";
import { listEvents, recordEvent } from "./audit.ts";
import { auditSource, requireAdmin, type OrgEnv } from "./auth.ts";
import { chatDetail, chatsCsv, listChats } from "./chats.ts";
import { readCompany, updateCompany, type CompanyDefaults } from "./company.ts";
import { connectionRoutes, type ConnectionDeps } from "./connection-routes.ts";
import {
  DeviceInventoryUnavailable,
  listCompanyDevices,
  removeCompanyDevice,
  type DeviceInventory,
} from "./devices.ts";
import {
  OrgFailure,
  changeMembers,
  createGroup,
  groupMembers,
  listGroups,
  listPeople,
  removeGroup,
  renameGroup,
  setAccess,
  setManager,
  setRole,
} from "./directory.ts";
import { body, idParam, query } from "./http.ts";
import type { IdentityIssuer } from "./identity.ts";
import { managedConnectorRoutes } from "./managed-connector-routes.ts";
import { policyRoutes } from "./policy-routes.ts";
import { ruleRoutes } from "./rule-routes.ts";
import { slackAppRoutes } from "./slack-app-routes.ts";
import { companyUsage, usageCsv, withLimitShares } from "./usage-report.ts";

export type AdminDeps = {
  sql: Sql;
  fixedAdmins: readonly string[];
  company: CompanyDefaults;
  secretKey: Buffer;
  upstream: ConnectionDeps["upstream"];
  devices: DeviceInventory;
  identity: IdentityIssuer | null;
  agentsDomain: string | null;
  allowedDomains: readonly string[];
  publicUrl: string | null;
  webhookFetch: typeof fetch;
  computerChoices?: AgentComputerChoices;
  traced?: boolean;
  now?: () => number;
};

const deviceIdPattern = /^(desktop|phone|computer|session):[a-z0-9-]{1,63}(:[A-Za-z0-9_]{1,64})?$/;

export function adminRoutes(deps: AdminDeps): Hono<OrgEnv> {
  const { sql } = deps;
  const app = new Hono<OrgEnv>();
  app.use("*", requireAdmin);

  app.get("/people", async (c) => {
    const page = await listPeople(sql, query(c, CompanyPeopleQuery), deps.fixedAdmins);
    return c.json({ ...page, people: await withLimitShares(sql, page.people) });
  });

  app.patch("/people/:id", async (c) => {
    const { role, managerId } = await body(c, UpdateCompanyPersonBody);
    const personId = idParam(c);
    if (role !== undefined) {
      const { person, previous } = await setRole(sql, personId, role, deps.fixedAdmins);
      if (previous !== role) {
        await recordEvent(sql, auditSource(c.get("caller")), {
          action: "role_changed",
          object: { kind: "person", id: person.id, label: person.name ?? person.email },
          detail: { from: previous, to: role },
        });
      }
    }
    if (managerId !== undefined) {
      const { person, previous } = await setManager(sql, personId, managerId);
      if (previous !== managerId) {
        await recordEvent(sql, auditSource(c.get("caller")), {
          action: "manager_changed",
          object: { kind: "person", id: person.id, label: person.name ?? person.email },
          detail: { from: previous ?? "none", to: managerId ?? "none" },
        });
      }
    }
    const page = await listPeople(sql, { personId, limit: 1 }, deps.fixedAdmins);
    const [row] = await withLimitShares(sql, page.people);
    return c.json(row);
  });

  app.put("/people/:id/access", async (c) => {
    const { access } = await body(c, UpdateCompanyPersonAccessBody);
    const caller = c.get("caller");
    const { person, previous } = await setAccess(sql, {
      personId: idParam(c),
      access,
      callerId: caller.personId,
      fixedAdmins: deps.fixedAdmins,
      tellGateway: async (owner, blocked) => {
        try {
          await deps.devices.setAccess(owner, blocked);
        } catch (error) {
          if (error instanceof DeviceInventoryUnavailable) throw new OrgFailure("unavailable", 503);
          throw error;
        }
      },
    });
    if (previous !== access) {
      await recordEvent(sql, auditSource(caller), {
        action: access === "removed" ? "access_removed" : "access_restored",
        object: { kind: "person", id: person.id, label: person.name ?? person.email },
      });
    }
    const page = await listPeople(sql, { personId: person.id, limit: 1 }, deps.fixedAdmins);
    const [row] = await withLimitShares(sql, page.people);
    return c.json(row);
  });

  app.get("/directory", async (c) => {
    const [people, groups] = await Promise.all([
      sql.query<{ count: string }>(
        "SELECT count(*) AS count FROM org_people WHERE NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = org_people.id)",
      ),
      sql.query<{ count: string }>("SELECT count(*) AS count FROM org_groups"),
    ]);
    return c.json({
      source: "sign_in",
      people: Number(people.rows[0]?.count ?? 0),
      groups: Number(groups.rows[0]?.count ?? 0),
    });
  });

  app.get("/groups", async (c) => c.json({ groups: await listGroups(sql) }));

  app.post("/groups", async (c) => {
    const { name } = await body(c, CompanyGroupBody);
    const group = await createGroup(sql, name);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "group_created",
      object: { kind: "group", id: group.id, label: group.name },
    });
    return c.json(group, 201);
  });

  app.patch("/groups/:id", async (c) => {
    const { name } = await body(c, CompanyGroupBody);
    const { group, previous } = await renameGroup(sql, idParam(c), name);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "group_renamed",
      object: { kind: "group", id: group.id, label: group.name },
      detail: { from: previous },
    });
    return c.json(group);
  });

  app.delete("/groups/:id", async (c) => {
    const group = await removeGroup(sql, idParam(c));
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "group_removed",
      object: { kind: "group", id: group.id, label: group.name },
      detail: { members: group.members },
    });
    return c.body(null, 204);
  });

  app.get("/groups/:id/members", async (c) => c.json({ people: await groupMembers(sql, idParam(c)) }));

  app.post("/groups/:id/members", async (c) => {
    const change = await body(c, CompanyGroupMembersBody);
    const { group, added, removed } = await changeMembers(sql, idParam(c), change);
    if (added + removed > 0) {
      await recordEvent(sql, auditSource(c.get("caller")), {
        action: "group_members_changed",
        object: { kind: "group", id: group.id, label: group.name },
        detail: { added, removed },
      });
    }
    return c.json({ members: group.members });
  });

  app.get("/company", async (c) => c.json(await readCompany(sql, deps.company)));

  app.patch("/company", async (c) => {
    const change = await body(c, UpdateCompanyInfoBody);
    const { before, after } = await updateCompany(sql, deps.company, change);
    if (before.name !== after.name || before.timeZone !== after.timeZone) {
      await recordEvent(sql, auditSource(c.get("caller")), {
        action: "policies_changed",
        object: { kind: "company", id: null, label: after.name },
        detail: { name: after.name, timeZone: after.timeZone },
      });
    }
    return c.json(after);
  });

  app.get("/audit/events", async (c) => c.json(await listEvents(sql, query(c, CompanyEventsQuery))));

  app.get("/audit/chats", async (c) => c.json(await listChats(sql, query(c, CompanyAuditQuery))));

  app.get("/audit/chats.csv", async (c) => {
    const filter = query(c, CompanyAuditQuery);
    const csv = await chatsCsv(sql, filter);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "audit_exported",
      object: { kind: "chats", id: null, label: "chats" },
    });
    return c.body(csv, 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="polen-chats.csv"',
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'",
    });
  });

  app.get("/audit/chats/:id", async (c) => {
    const detail = await chatDetail(sql, idParam(c));
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "chat_viewed",
      object: { kind: "chat", id: detail.entry.id, label: detail.entry.title ?? detail.entry.id },
      detail: { owner: detail.entry.person.email },
    });
    return c.json(detail);
  });

  app.get("/usage", async (c) => c.json(await companyUsage(sql, query(c, CompanyUsageQuery).month)));

  app.get("/usage.csv", async (c) => {
    const { month } = query(c, CompanyUsageQuery);
    const csv = await usageCsv(sql, month);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "usage_exported",
      object: { kind: "usage", id: month, label: month },
    });
    return c.body(csv, 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="polen-usage-${month}.csv"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'",
    });
  });

  app.get("/devices", async (c) => c.json(await listCompanyDevices(sql, deps.devices, query(c, CompanyDevicesQuery))));

  app.delete("/devices/:id", async (c) => {
    const id = c.req.param("id");
    if (!deviceIdPattern.test(id)) throw new OrgFailure("not_found", 404);
    const { device, email } = await removeCompanyDevice(sql, deps.devices, id);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "device_removed",
      object: { kind: device.kind, id: device.id, label: device.name || device.kind },
      detail: { owner: email },
    });
    return c.body(null, 204);
  });

  app.route("/connections", connectionRoutes({ sql, secretKey: deps.secretKey, upstream: deps.upstream }));
  app.route("/", ruleRoutes(sql));
  app.route(
    "/managed-connectors",
    managedConnectorRoutes({ sql, secretKey: deps.secretKey, identity: deps.identity, lookup: deps.upstream.lookup }),
  );
  app.route("/slack", slackAppRoutes({ sql, secretKey: deps.secretKey, fetch: deps.upstream.fetch }));
  app.route(
    "/",
    agentAdminRoutes({
      sql,
      agentsDomain: deps.agentsDomain,
      allowedDomains: deps.allowedDomains,
      secretKey: deps.secretKey,
      publicUrl: deps.publicUrl,
      slackFetch: deps.upstream.fetch,
      webhookFetch: deps.webhookFetch,
      lookup: deps.upstream.lookup,
      traced: deps.traced ?? false,
      ...(deps.computerChoices ? { computerChoices: deps.computerChoices } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  app.route("/", policyRoutes(sql));

  return app;
}
