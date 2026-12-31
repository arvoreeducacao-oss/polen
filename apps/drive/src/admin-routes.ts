import { Hono } from "hono";
import {
  CreateHoldBody,
  DriveAdminMatchQuery,
  DriveAuditQuery,
  DriveHoldPreviewQuery,
  DriveId,
  DrivePolicy,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { auditPage, readPolicy, requireAdmin, writePolicy } from "./admin.ts";
import type { DriveEnv } from "./auth.ts";
import { createHold, findFolders, findPeople, listHolds, previewHold, releaseHold } from "./holds.ts";
import { DriveFailure } from "./items.ts";

export function adminRoutes(sql: Sql): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/admin/policy", async (c) => {
    await requireAdmin(sql, c.get("caller"));
    return c.json(await readPolicy(sql));
  });

  routes.get("/client-policy", async (c) => c.json({ offlineCopyDays: (await readPolicy(sql)).offlineCopyDays }));

  routes.put("/admin/policy", async (c) => {
    const parsed = DrivePolicy.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json(await writePolicy(sql, c.get("caller"), parsed.data));
  });

  routes.get("/admin/audit", async (c) => {
    const query = DriveAuditQuery.safeParse(c.req.query());
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json(await auditPage(sql, c.get("caller"), query.data));
  });

  routes.get("/admin/holds", async (c) => c.json({ holds: await listHolds(sql, c.get("caller")) }));

  routes.get("/admin/holds/preview", async (c) => {
    const query = DriveHoldPreviewQuery.safeParse({ kind: c.req.query("kind"), id: c.req.query("id") });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json(await previewHold(sql, c.get("caller"), query.data));
  });

  routes.post("/admin/holds", async (c) => {
    const parsed = CreateHoldBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json(await createHold(sql, c.get("caller"), parsed.data), 201);
  });

  routes.delete("/admin/holds/:id", async (c) => {
    const id = DriveId.safeParse(c.req.param("id"));
    if (!id.success) throw new DriveFailure("not_found", 404);
    await releaseHold(sql, c.get("caller"), id.data);
    return c.json({ released: true });
  });

  routes.get("/admin/people", async (c) => {
    const query = DriveAdminMatchQuery.safeParse({ q: c.req.query("q") });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json({ people: await findPeople(sql, c.get("caller"), query.data.q) });
  });

  routes.get("/admin/folders", async (c) => {
    const query = DriveAdminMatchQuery.safeParse({ q: c.req.query("q") });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json({ folders: await findFolders(sql, c.get("caller"), query.data.q) });
  });

  return routes;
}
