import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  WidgetRecipe,
  maxPhoneWidgets,
  type KeepPhoneWidgetBody,
  type MyPhoneWidgets,
  type PhonePlatform,
  type PhoneWidget,
  type PhoneWidgetProblem,
} from "@polen/shared";
import { recordEvent } from "./audit.ts";
import { auditSource, type OrgCaller } from "./auth.ts";
import { OrgFailure, newOrgId } from "./directory.ts";
import type { FeatureFlags } from "./feature-flags.ts";
import { canFeedWidget, type ManagedCallDeps } from "./managed-connector-calls.ts";
import type { WidgetPhones } from "./widget-phones.ts";

const Problem = z.enum(["no_access", "unavailable", "changed"]).nullable().catch(null);

const WidgetRow = z.object({
  id: z.string(),
  family: z.string(),
  revision: z.string(),
  state: z.enum(["active", "stopped"]),
  problem: Problem,
  title: z.string(),
  read_at: z.coerce.date().nullable(),
});

const columns = "id, family, revision, state, problem, recipe->>'title' AS title, read_at";

function widgetOf(raw: unknown): PhoneWidget {
  const { read_at, ...row } = WidgetRow.parse(raw);
  return { ...row, readAt: read_at?.toISOString() ?? null };
}

export type PhoneWidgetsDeps = {
  sql: Sql;
  calls: ManagedCallDeps;
  featureFlags: FeatureFlags;
  phones: WidgetPhones | null;
  app: string | null;
  onKept?: () => void;
};

async function requireFeature(deps: PhoneWidgetsDeps, caller: OrgCaller): Promise<WidgetPhones> {
  if (caller.agentId !== null) throw new OrgFailure("forbidden", 403);
  const features = await deps.featureFlags.enabledFor({ email: caller.email });
  if (!features.includes("phone-widgets")) throw new OrgFailure("forbidden", 403);
  if (!deps.phones) throw new OrgFailure("unavailable", 503);
  return deps.phones;
}

async function platformsOf(phones: WidgetPhones, email: string): Promise<PhonePlatform[] | null> {
  try {
    return [...new Set((await phones.phonesOf([email])).map((phone) => phone.platform))];
  } catch {
    return null;
  }
}

export async function myPhoneWidgets(deps: PhoneWidgetsDeps, caller: OrgCaller): Promise<MyPhoneWidgets> {
  const phones = await requireFeature(deps, caller);
  const [rows, platforms] = await Promise.all([
    deps.sql.query(`SELECT ${columns} FROM org_phone_widgets WHERE person_id = $1 ORDER BY created_at, id`, [
      caller.personId,
    ]),
    platformsOf(phones, caller.email),
  ]);
  return { widgets: rows.rows.map(widgetOf), phones: platforms, app: deps.app };
}

export async function keepPhoneWidget(
  deps: PhoneWidgetsDeps,
  caller: OrgCaller,
  input: KeepPhoneWidgetBody,
): Promise<PhoneWidget> {
  await requireFeature(deps, caller);
  if (!(await canFeedWidget(deps.calls, input.connectorId, caller, input.tool))) {
    throw new OrgFailure("tool_not_allowed", 403);
  }
  const kept = await deps.sql.transaction(async (tx) => {
    await tx.query("SELECT 1 FROM org_people WHERE id = $1 FOR UPDATE", [caller.personId]);
    const others = await tx.query<{ count: string }>(
      "SELECT count(*) AS count FROM org_phone_widgets WHERE person_id = $1 AND family <> $2",
      [caller.personId, input.family],
    );
    if (Number(others.rows[0]?.count ?? 0) >= maxPhoneWidgets) throw new OrgFailure("too_many_widgets", 409);
    return tx.query(
      `INSERT INTO org_phone_widgets (id, person_id, family, revision, connector_id, tool, recipe, time_zone, locale)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (person_id, family) DO UPDATE SET
         revision = EXCLUDED.revision, connector_id = EXCLUDED.connector_id, tool = EXCLUDED.tool,
         recipe = EXCLUDED.recipe, time_zone = EXCLUDED.time_zone, locale = EXCLUDED.locale,
         state = 'active', problem = NULL, failures = 0, updated_at = now(), next_read_at = now()
       RETURNING ${columns}`,
      [
        newOrgId(),
        caller.personId,
        input.family,
        input.revision,
        input.connectorId,
        input.tool,
        JSON.stringify(input.recipe),
        input.timeZone,
        input.locale,
      ],
    );
  });
  const widget = widgetOf(kept.rows[0]);
  await recordEvent(deps.sql, auditSource(caller), {
    action: "phone_widget_kept",
    object: { kind: "phone_widget", id: widget.id, label: widget.title },
    detail: { tool: input.tool },
  });
  deps.onKept?.();
  return widget;
}

export async function removePhoneWidget(deps: PhoneWidgetsDeps, caller: OrgCaller, id: string): Promise<void> {
  if (caller.agentId !== null) throw new OrgFailure("forbidden", 403);
  const found = await deps.sql.query(`SELECT ${columns} FROM org_phone_widgets WHERE id = $1 AND person_id = $2`, [
    id,
    caller.personId,
  ]);
  if (!found.rows[0]) throw new OrgFailure("not_found", 404);
  const widget = widgetOf(found.rows[0]);
  await deps.sql.query("DELETE FROM org_phone_widgets WHERE id = $1", [id]);
  await deps.phones?.forget(id).catch(() => undefined);
  await recordEvent(deps.sql, auditSource(caller), {
    action: "phone_widget_removed",
    object: { kind: "phone_widget", id: widget.id, label: widget.title },
  });
}

const DueRow = z.object({
  id: z.string(),
  revision: z.string(),
  connector_id: z.string(),
  tool: z.string(),
  recipe: WidgetRecipe,
  time_zone: z.string(),
  locale: z.string(),
  failures: z.number().int(),
  read_at: z.coerce.date().nullable(),
  person_id: z.string(),
  email: z.string().toLowerCase(),
  name: z.string().nullable(),
  active: z.boolean(),
});
export type DueWidget = z.infer<typeof DueRow>;

export async function takeDueWidgets(sql: Sql, now: Date, limit: number, leaseMinutes: number): Promise<DueWidget[]> {
  const result = await sql.query(
    `WITH due AS (
       SELECT id FROM org_phone_widgets WHERE state = 'active' AND next_read_at <= $1
       ORDER BY next_read_at LIMIT $2 FOR UPDATE SKIP LOCKED
     ), taken AS (
       UPDATE org_phone_widgets w SET next_read_at = $1::timestamptz + make_interval(mins => $3)
       FROM due WHERE w.id = due.id RETURNING w.*
     )
     SELECT taken.*, p.email, p.name, p.active FROM taken JOIN org_people p ON p.id = taken.person_id`,
    [now.toISOString(), limit, leaseMinutes],
  );
  return result.rows.flatMap((row) => {
    const parsed = DueRow.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

export async function settleWidget(
  sql: Sql,
  widget: Pick<DueWidget, "id" | "revision">,
  next: {
    at: Date;
    readAt?: Date;
    failures?: number;
    problem?: PhoneWidgetProblem | null;
    stopped?: boolean;
  },
): Promise<boolean> {
  const result = await sql.query(
    `UPDATE org_phone_widgets SET
       next_read_at = $3,
       read_at = coalesce($4, read_at),
       failures = coalesce($5, failures),
       problem = CASE WHEN $6 THEN $7 ELSE problem END,
       state = CASE WHEN $8 THEN 'stopped' ELSE state END
     WHERE id = $1 AND revision = $2 RETURNING id`,
    [
      widget.id,
      widget.revision,
      next.at.toISOString(),
      next.readAt?.toISOString() ?? null,
      next.failures ?? null,
      next.problem !== undefined,
      next.problem ?? null,
      next.stopped ?? false,
    ],
  );
  return result.rows.length > 0;
}

export async function keptRevision(sql: Sql, id: string): Promise<string | null> {
  const result = await sql.query<{ revision: string }>("SELECT revision FROM org_phone_widgets WHERE id = $1", [id]);
  return result.rows[0]?.revision ?? null;
}

export async function readAgainNow(sql: Sql, id: string): Promise<void> {
  await sql.query("UPDATE org_phone_widgets SET next_read_at = now() WHERE id = $1 AND state = 'active'", [id]);
}
